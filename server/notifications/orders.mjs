import { pool } from '../../db/client.mjs';
import { EmailDeliveryError, isEmailConfigured, sendEmail } from './email.mjs';
import { logger, withRequestLogContext } from '../logger.mjs';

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

export async function dispatchOrderNotifications() {
    if (!transport) return;
    if (dispatching) return dispatching;
    // A webhook may wake the dispatcher, but the queue can contain orders from other sites.
    dispatching = withRequestLogContext({}, () => sendPending(transport));
    try {
        await dispatching;
    } finally {
        dispatching = null;
    }
}

async function sendPending(send) {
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
            const { rows: [row] } = await client.query(`SELECT id, order_id, payload,
                (SELECT site_id FROM orders WHERE orders.id = order_notifications.order_id) AS site_id
                FROM order_notifications
                WHERE sent_at IS NULL AND payload->>'to' IS NOT NULL AND next_attempt_at <= now()
                ORDER BY next_attempt_at, created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`);
            if (!row) {
                await client.query('COMMIT');
                break;
            }
            let accepted = false;
            try {
                await send({ ...orderEmail(row.payload), idempotencyKey: row.id });
                accepted = true;
            } catch (error) {
                const err = error instanceof EmailDeliveryError ? error : undefined;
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
