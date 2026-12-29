import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { Hono } from 'hono';
import { pool } from './client.mjs';
import { createOrder, saveOrderNotificationSettings } from './orders.mjs';
import { createUser } from './users.mjs';
import { savePaymentIntegration } from './sitePaymentIntegrations.mjs';
import { authenticateCustomerLink, inspectCustomerLink, revokeCustomerLink } from './customerLinks.mjs';
import { getPublicOrderStatus, postProdamusWebhook } from '../server/api/orders.mjs';
import { getCustomerAccessPage } from '../server/api/customerAccess.mjs';
import { CUSTOMER_ACCESS_PATH } from '../server/authLink.mjs';
import { dispatchOrderNotifications, setOrderNotificationTransport } from '../server/notifications/orders.mjs';
import { signProdamusRequest } from '../server/payments/prodamus.mjs';
import { MY_ORDERS_KEY, MY_ORDERS_PATH } from '../shared/systemPages.mjs';

after(() => pool.end());

test('customer-paid mail is independent, addressed safely and retried with the same published link', async (t) => {
    if (process.env.RUN_CUSTOMER_NOTIFICATIONS_TESTS !== '1') return t.skip('Requires an isolated customer notifications database');
    assert.match(process.env.CUSTOMER_NOTIFICATIONS_TEST_DATABASE || '', /test/);
    assert.equal((await pool.query('SELECT current_database()')).rows[0].current_database, process.env.CUSTOMER_NOTIFICATIONS_TEST_DATABASE);
    const previousFlag = process.env.CUSTOMER_ORDER_NOTIFICATIONS;
    const previousKey = process.env.CUSTOMER_LINK_ENCRYPTION_KEY;
    process.env.CUSTOMER_ORDER_NOTIFICATIONS = '1';
    delete process.env.CUSTOMER_LINK_ENCRYPTION_KEY;
    setOrderNotificationTransport(null);

    const suffix = randomUUID();
    const slug = `customer-email-${suffix}`;
    const originalHost = `${slug}.example.org`;
    const primaryHost = `primary-${slug}.example.org`;
    const { rows: [site] } = await pool.query(`INSERT INTO sites (slug, name, seo)
        VALUES ($1, $2, $3) RETURNING id`, [slug, 'Магазин <Север>', { primaryDomain: primaryHost }]);
    const directory = await mkdtemp(join(tmpdir(), 'kroy-customer-notifications-'));
    const users = [];
    t.after(async () => {
        setOrderNotificationTransport(null);
        for (const [name, value] of [['CUSTOMER_ORDER_NOTIFICATIONS', previousFlag], ['CUSTOMER_LINK_ENCRYPTION_KEY', previousKey]]) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
        await pool.query('DELETE FROM domains WHERE site_id = $1', [site.id]);
        await pool.query('DELETE FROM site_memberships WHERE site_id = $1', [site.id]);
        await pool.query('DELETE FROM pages WHERE site_id = $1', [site.id]);
        await pool.query('DELETE FROM sites WHERE id = $1', [site.id]);
        await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
        await rm(directory, { recursive: true, force: true });
    });
    await pool.query('INSERT INTO domains (site_id, hostname) VALUES ($1, $2), ($1, $3)', [site.id, originalHost, primaryHost]);
    const sellerEmail = `seller-${suffix}@example.test`;
    const buyerEmail = `buyer-${suffix}@example.test`;
    const providerEmail = `edited-at-provider-${suffix}@example.test`;
    const account = await createUser({ email: `account-${suffix}@example.test`, password: 'order mail test password' });
    users.push(account.id);
    await saveOrderNotificationSettings(site.id, sellerEmail);
    const integration = { provider: 'prodamus', settings: { payformDomain: 'merchant.payform.ru', secretKey: 'fixture-merchant-key' } };
    await savePaymentIntegration(site.id, integration.provider, integration.settings);
    const { rows: [page] } = await pool.query('SELECT id FROM pages WHERE site_id = $1 AND system_key = $2', [site.id, MY_ORDERS_KEY]);
    const { rows: [product] } = await pool.query(`INSERT INTO products (site_id, name, price, type)
        VALUES ($1, '<Консультация>', 499, 'service') RETURNING id`, [site.id]);
    const create = (host, buyer, scheme = 'https') => createOrder(site.id, product.id, integration, `${scheme}://${host}`, buyer);
    const guest = await create(originalHost, { customerEmail: buyerEmail });
    const owned = await create(primaryHost, { userId: account.id, customerEmail: 'checkout-edit@example.test' });

    function context(host, token, body, signature, user) {
        const request = new Request(`https://${host}/api/payments`, {
            method: body ? 'POST' : 'GET', headers: { Host: host, 'Content-Type': 'application/json', Sign: signature || '' },
            body: body && JSON.stringify(body),
        });
        return {
            req: { raw: request, header: (name) => request.headers.get(name), param: () => token },
            get: () => user?.accessLevel === 'customer' ? { token: user }
                : user ? { session: { user: { ...user, sessionVersion: 0, accessLevel: 'full' } } } : null,
            json: (value, status, headers) => ({ value, status, headers }),
            text: (value, status) => ({ value, status }),
        };
    }
    const pay = async (order, externalId) => {
        const event = { order_num: order.id, order_id: externalId, domain: integration.settings.payformDomain,
            sum: '499.00', date: '2026-12-29T12:00:00+03:00', payment_status: 'success', customer_email: providerEmail };
        const response = await postProdamusWebhook(context(originalHost, null, event, signProdamusRequest(event, integration.settings.secretKey)));
        assert.deepEqual(response, { status: 200, value: 'success' });
    };
    await Promise.all([pay(guest, '510001'), pay(guest, '510001'), pay(owned, '510002')]);
    const { rows: [buyer] } = await pool.query('SELECT id FROM users WHERE email = $1', [buyerEmail]);
    users.push(buyer.id);
    const queue = async (order) => (await pool.query(`SELECT id, event, payload, sent_at, next_attempt_at > now() AS deferred
        FROM order_notifications WHERE order_id = $1 ORDER BY event`, [order.id])).rows;
    for (const [order, recipient] of [[guest, buyerEmail], [owned, account.email]]) {
        const rows = await queue(order);
        assert.deepEqual(rows.map(({ event }) => event), ['order.customer.paid', 'order.paid']);
        assert.deepEqual(rows[0].payload, { to: recipient });
        assert.equal(rows[1].payload.to, sellerEmail);
        assert.equal(rows[0].sent_at, null, 'payment succeeds without SMTP');
    }
    const publication = { nginxDir: join(directory, 'nginx'), sitesDir: join(directory, 'sites') };
    const releaseId = '20261229000100000';
    const release = join(publication.sitesDir, slug, releaseId);
    await mkdir(join(publication.nginxDir, 'sites'), { recursive: true });
    await mkdir(release, { recursive: true });
    const publish = (hostnames) => writeFile(join(release, 'dynamic-pages.json'), JSON.stringify({
        hostnames, siteId: site.id, pages: [{ id: page.id, path: MY_ORDERS_PATH, systemKey: MY_ORDERS_KEY }],
    }));
    await writeFile(join(publication.nginxDir, 'sites', `${slug}.conf`), `# Kroy release: ${releaseId}\n`);
    const due = () => pool.query(`UPDATE order_notifications SET next_attempt_at = now()
        WHERE event = 'order.customer.paid' AND sent_at IS NULL`);
    const attempt = [];
    let failBuyer = false;
    const send = async (message) => {
        attempt.push(message);
        if (failBuyer && message.to === buyerEmail) throw new Error('test SMTP failure');
    };
    const dispatch = () => dispatchOrderNotifications(publication);
    setOrderNotificationTransport(send);
    await dispatch();
    assert.deepEqual(attempt.map(({ to }) => to), [sellerEmail, sellerEmail], 'unpublished route does not block the seller');
    assert.equal((await queue(guest))[0].deferred, true);

    await publish([originalHost, primaryHost]);
    await due();
    await dispatch();
    assert.equal(attempt.length, 2, 'missing key delays only the customer event');
    assert.equal((await queue(owned))[0].deferred, true);
    assert.equal((await inspectCustomerLink(site.id, buyer.id)).status, 'not_issued');

    process.env.CUSTOMER_LINK_ENCRYPTION_KEY = 'customer-order-mail-test-key-with-sufficient-length';
    await due();
    failBuyer = true;
    await Promise.all([dispatch(), dispatch()]);
    const failed = attempt.find((message) => message.to === buyerEmail);
    assert.ok(failed);
    const readLink = ({ text }) => new URL(/^Мои заказы: (.+)$/m.exec(text)[1]);
    const link = readLink(failed);
    assert.equal(link.hostname, originalHost);
    assert.match(link.hash, /^#token=[A-Za-z0-9_-]{43}$/);
    assert.match(failed.html, /&lt;Север&gt;.*&lt;Консультация&gt;/s);
    assert.match(failed.html, /Мои заказы/);
    assert.match(failed.text, /Заказ № 100001/);
    assert.match(failed.text, /не фискальный чек/);
    assert.equal((await queue(guest))[0].sent_at, null);
    assert.equal((await queue(guest))[0].deferred, true);
    assert.ok((await queue(owned))[0].sent_at);
    assert.equal(readLink(attempt.find((message) => message.to === account.email)).hostname, primaryHost);

    const status = (order, host, user) => getPublicOrderStatus(context(host, order.token, null, null, user), publication);
    const customerStatus = await status(owned, primaryHost, account);
    assert.equal(customerStatus.headers['Cache-Control'], 'no-store');
    assert.deepEqual(customerStatus.value, {
        orderNumber: owned.orderNumber, paymentStatus: 'paid', fulfillmentStatus: 'pending', isTest: false,
        providerStatus: 'success', customerEmailExpected: true, canOpenMyOrders: true,
    });
    assert.equal((await status(owned, primaryHost)).value.canOpenMyOrders, false);
    assert.equal((await status(guest, originalHost, account)).value.canOpenMyOrders, false);

    await publish([primaryHost]);
    await due();
    failBuyer = false;
    await dispatch();
    assert.equal(attempt.filter(({ to }) => to === buyerEmail).length, 1, 'a pinned hostname cannot fall back');
    assert.equal((await status(owned, originalHost, account)).value.canOpenMyOrders, false);
    await publish([originalHost, primaryHost]);
    await due();
    await dispatch();
    const retried = attempt.filter(({ to }) => to === buyerEmail).at(-1);
    assert.equal(retried.idempotencyKey, failed.idempotencyKey);
    assert.equal(readLink(retried).href === link.href, true);
    assert.ok((await queue(guest))[0].sent_at);

    setOrderNotificationTransport(null);
    const again = await create(primaryHost, { customerEmail: buyerEmail });
    await pay(again, '510003');
    setOrderNotificationTransport(async (message) => {
        if (message.to === sellerEmail) throw new Error('test seller SMTP failure');
        await send(message);
    });
    await dispatch();
    assert.ok((await queue(again))[0].sent_at, 'seller SMTP failure does not block customer mail');
    assert.equal((await queue(again))[1].deferred, true);
    setOrderNotificationTransport(send);
    await pool.query(`UPDATE order_notifications SET next_attempt_at = now() WHERE order_id = $1 AND event = 'order.paid'`, [again.id]);
    await dispatch();
    assert.ok((await queue(again))[1].sent_at);
    assert.equal(readLink(attempt.filter(({ to }) => to === buyerEmail).at(-1)).href === link.href, true);
    assert.equal(JSON.stringify(await queue(again)).includes(link.hash.slice(7)), false);
    assert.equal(attempt.some(({ to }) => to === providerEmail || to === 'checkout-edit@example.test'), false);
    const identity = await authenticateCustomerLink(link.hash.slice(7), originalHost, null);
    const scopedSession = { ...identity, accessLevel: 'customer', customerExpiresAt: Date.now() + 60_000 };
    assert.equal((await status(guest, originalHost, scopedSession)).value.canOpenMyOrders, true);
    assert.equal((await status(guest, primaryHost, scopedSession)).value.canOpenMyOrders, false);

    const count = attempt.filter(({ to }) => to === buyerEmail).length;
    await revokeCustomerLink(site.id, buyer.id);
    assert.equal((await status(guest, originalHost, scopedSession)).value.canOpenMyOrders, false);
    setOrderNotificationTransport(null);
    const revoked = await create(originalHost, { customerEmail: buyerEmail });
    await pay(revoked, '510004');
    setOrderNotificationTransport(send);
    await dispatch();
    assert.equal(attempt.filter(({ to }) => to === buyerEmail).length, count);
    assert.ok((await queue(revoked))[1].sent_at);
    assert.equal((await inspectCustomerLink(site.id, buyer.id)).status, 'revoked');

    await t.test('a localhost checkout waits for its own published route and keeps its port', async (t) => {
        const previousMode = process.env.NODE_ENV;
        const previousOrigin = process.env.KROY_DEV_ORIGIN;
        t.after(() => {
            if (previousMode === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = previousMode;
            if (previousOrigin === undefined) delete process.env.KROY_DEV_ORIGIN;
            else process.env.KROY_DEV_ORIGIN = previousOrigin;
        });
        const hostname = `${slug}.localhost`;
        const authority = `${hostname}:9147`;
        const app = new Hono();
        app.get(CUSTOMER_ACCESS_PATH, (c) => getCustomerAccessPage(c, publication));
        const accessPage = () => app.request(`http://${authority}${CUSTOMER_ACCESS_PATH}`, { headers: { Host: authority } });
        const email = `local-${suffix}@example.test`;
        await pool.query('INSERT INTO domains (site_id, hostname) VALUES ($1, $2)', [site.id, hostname]);
        const local = await create(authority, { customerEmail: email }, 'http');
        setOrderNotificationTransport(null);
        await pay(local, '510005');
        users.push((await pool.query('SELECT id FROM users WHERE email = $1', [email])).rows[0].id);
        setOrderNotificationTransport(send);
        const localMail = () => attempt.find(({ to }) => to === email);

        process.env.NODE_ENV = 'production';
        await publish([originalHost, primaryHost, hostname]);
        await dispatch();
        assert.equal((await accessPage()).status, 404);
        assert.equal(localMail(), undefined);
        assert.equal((await queue(local))[0].deferred, true);

        process.env.NODE_ENV = 'development';
        process.env.KROY_DEV_ORIGIN = 'http://localhost:8080';
        await publish([originalHost, primaryHost]);
        assert.match(await (await accessPage()).text(), /data-orders-published="false"/);
        await due();
        await dispatch();
        assert.equal(localMail(), undefined, 'public publication is not a fallback for local checkout');
        assert.equal((await queue(local))[0].deferred, true);

        await publish([originalHost, primaryHost, hostname]);
        assert.match(await (await accessPage()).text(), /data-orders-published="true"/);
        await due();
        await dispatch();
        assert.equal(readLink(localMail()).origin, `http://${authority}`);
        assert.ok((await queue(local))[0].sent_at);
    });
});
