import { pool } from '../../db/client.mjs';
import { EmailDeliveryError, isEmailConfigured, sendEmail } from './email.mjs';
import { logger, withRequestLogContext } from '../logger.mjs';
import { prepareCustomerLink } from '../../db/customerLinks.mjs';
import { customerAccessLink, isCustomerAccessOrigin, isLocalSiteHostname } from '../authLink.mjs';
import { getPublishedDynamicPage } from '../api/sitePublicationState.mjs';
import { MY_ORDERS_KEY, MY_ORDERS_PATH } from '../../shared/systemPages.mjs';
import { isSeoDomain } from '../../shared/seo.mjs';
import customerOrderEmail from './customerOrderEmail.mjs';

const log = logger.child({ module: 'orderNotifications' });
let transport = null;
let dispatching = null;

export function setOrderNotificationTransport(send) { transport = send; }

export function startOrderNotifications() {
    if (!isEmailConfigured()) return;
    pool.on('error', (err) => log.error({ err, operation: 'databaseConnection' }, 'Idle database connection failed'));
    setOrderNotificationTransport(({ idempotencyKey, ...message }) => sendEmail({
        ...message,
        messageId: `<order-notification-${idempotencyKey}@oysite.ru>`,
    }));
    void dispatchOrderNotifications();
    setInterval(dispatchOrderNotifications, 30_000).unref();
}

export function orderEmail(payload) {
    return {
        to: payload.to,
        subject: `${payload.isTest ? '[Тест] ' : ''}Новый оплаченный заказ — ${payload.siteName}`,
        text: [payload.siteName, `Заказ: ${payload.orderId}`,
            ...payload.items.map((item) => `${item.name} × ${item.quantity}: ${item.unitPrice} ${payload.currency}`),
            `Сумма: ${payload.total} ${payload.currency}`, `Дата оплаты: ${payload.paidAt}`,
            `Телефон: ${payload.customerPhone || 'не указан'}`, `Email: ${payload.customerEmail || 'не указан'}`,
            payload.adminUrl].join('\n'),
    };
}

export async function dispatchOrderNotifications(publicationOptions) {
    if (!transport) return;
    if (dispatching) return dispatching;
    // A webhook may wake the dispatcher, but the queue can contain orders from other sites.
    dispatching = withRequestLogContext({}, () => sendPending(transport, publicationOptions));
    try {
        await dispatching;
    } finally {
        dispatching = null;
    }
}

async function lockPendingNotification(client, id = null) {
    const { rows: [row] } = await client.query(`SELECT id, order_id, event, payload,
        (SELECT site_id FROM orders WHERE orders.id = order_notifications.order_id) AS site_id
        FROM order_notifications
        WHERE sent_at IS NULL AND payload->>'to' IS NOT NULL AND next_attempt_at <= now()
            AND event IN ('order.paid', 'order.customer.paid') AND ($1::uuid IS NULL OR id = $1)
        ORDER BY next_attempt_at, created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`, [id]);
    return row;
}

async function readCustomerOrder(client, row) {
    const { rows: [order] } = await client.query(`SELECT o.order_number, o.items_total, o.currency, o.is_test, o.site_origin,
        s.id AS site_id, s.slug, s.name AS site_name, s.seo->>'primaryDomain' AS primary_domain,
        s.theme_id, s.theme_mode, s.theme_overrides, u.id AS user_id,
        sm.customer_link_hostname AS link_hostname, sm.customer_link_id AS link_id, sm.customer_link_revoked_at AS revoked_at,
        ARRAY(SELECT d.hostname FROM domains d WHERE d.site_id = s.id ORDER BY d.hostname) AS hostnames,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('name', i.name, 'unitPrice', i.unit_price::text,
            'quantity', i.quantity) ORDER BY i.sort_order, i.id)
            FROM order_items i WHERE i.order_id = o.id), '[]'::jsonb) AS items
        FROM orders o JOIN sites s ON s.id = o.site_id
        JOIN users u ON u.id = COALESCE(o.user_id, o.candidate_user_id)
        JOIN site_memberships sm ON sm.site_id = s.id AND sm.user_id = u.id
        WHERE o.id = $1 AND o.payment_status = 'paid' AND u.status = 'active' AND u.email = $2
            AND (o.user_id IS NOT NULL OR lower(o.checkout_email) = lower(u.email))`,
    [row.order_id, row.payload.to]);
    return order;
}

async function publishedLink(order, hostname, checkoutOrigin, publicationOptions, token) {
    if (!hostname || !order.hostnames.includes(hostname)) return null;
    // A localhost purchase must stay on its original origin, including on retries.
    if (isLocalSiteHostname(checkoutOrigin?.hostname) && checkoutOrigin.hostname !== hostname) return null;
    const link = customerAccessLink(hostname, token, checkoutOrigin);
    if (!link) return null;
    const published = await getPublishedDynamicPage({ id: order.site_id, slug: order.slug, hostname }, MY_ORDERS_KEY, publicationOptions);
    return published?.path === MY_ORDERS_PATH ? link : null;
}

async function prepareDelivery(client, row, publicationOptions) {
    const order = await readCustomerOrder(client, row);
    if (!order || order.revoked_at) return null;
    const origin = URL.parse(order.site_origin);
    const purchaseHost = isCustomerAccessOrigin(origin) ? origin.hostname : null;
    const primaryHost = order.primary_domain || order.hostnames.find(isSeoDomain);
    const candidates = order.link_hostname ? [order.link_hostname] : [...new Set([purchaseHost, primaryHost])];
    for (const hostname of candidates) {
        if (await publishedLink(order, hostname, origin, publicationOptions)) {
            return prepareCustomerLink(client, order.site_id, order.user_id, hostname, { showLink: true, recipient: row.payload.to });
        }
    }
    return null;
}

async function deferCustomerDelivery(client, row) {
    await client.query(`UPDATE order_notifications SET next_attempt_at = clock_timestamp() + interval '1 hour' WHERE id = $1`, [row.id]);
    log.warn({ siteId: row.site_id, orderId: row.order_id, notificationId: row.id }, 'Customer order notification deferred');
}

async function sendPending(send, publicationOptions) {
    let client;
    let dbError;
    const onClientError = (error) => { dbError = error; };
    try {
        client = await pool.connect();
        // A connection may fail while SMTP is in progress and no query is pending.
        client.on('error', onClientError);
        for (let i = 0; i < 20; i += 1) {
            // Commit each accepted message before moving to the next. SMTP may
            // still accept a message immediately before a crash or a lost reply.
            await client.query('BEGIN');
            const row = await lockPendingNotification(client);
            if (!row) {
                await client.query('COMMIT');
                break;
            }
            let link;
            let customerUrl;
            let customerOrder;
            if (row.event === 'order.customer.paid') {
                await client.query('SAVEPOINT prepare_customer_delivery');
                try {
                    link = await prepareDelivery(client, row, publicationOptions);
                } catch {
                    await client.query('ROLLBACK TO SAVEPOINT prepare_customer_delivery');
                }
                if (!link) {
                    await deferCustomerDelivery(client, row);
                    await client.query('COMMIT');
                    continue;
                }

                // Persist the link before SMTP; another worker may take this notification now.
                await client.query('COMMIT');
                await client.query('BEGIN');
                if (!await lockPendingNotification(client, row.id)) {
                    await client.query('COMMIT');
                    continue;
                }
                customerOrder = await readCustomerOrder(client, row);
                if (customerOrder && !customerOrder.revoked_at && customerOrder.link_id === link.linkId
                    && customerOrder.link_hostname === link.hostname) {
                    try {
                        customerUrl = await publishedLink(customerOrder, link.hostname, URL.parse(customerOrder.site_origin),
                            publicationOptions, link.token);
                    } catch { /* File errors are retried as unavailable publication. */ }
                }
                if (!customerUrl) {
                    await deferCustomerDelivery(client, row);
                    await client.query('COMMIT');
                    continue;
                }
            }

            let accepted = false;
            try {
                const message = link
                    ? customerOrderEmail(customerOrder, row.payload.to, customerUrl.href)
                    : orderEmail(row.payload);
                await send({ ...message, idempotencyKey: row.id });
                accepted = true;
            } catch (error) {
                const err = !link && error instanceof EmailDeliveryError ? error : undefined;
                log.error({
                    err, siteId: row.site_id, orderId: row.order_id, notificationId: row.id,
                    operation: 'sendOrderNotification',
                }, 'Order notification delivery failed');
            }
            if (accepted) {
                await client.query('UPDATE order_notifications SET sent_at = clock_timestamp() WHERE id = $1', [row.id]);
            } else {
                await client.query(`UPDATE order_notifications
                    SET next_attempt_at = clock_timestamp() + interval '5 minutes' WHERE id = $1`, [row.id]);
            }
            await client.query('COMMIT');
        }
    } catch (error) {
        dbError = error;
        log.error({ err: error, operation: 'dispatchOrderNotifications' }, 'Order notifications database operation failed');
    } finally {
        // Discard a failed connection, which also rolls back any open transaction.
        client?.off('error', onClientError);
        client?.release(dbError);
    }
}
