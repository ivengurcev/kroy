import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import CredentialsProvider from '@auth/core/providers/credentials';
import { decode, encode } from '@auth/core/jwt';
import { authHandler, initAuthConfig } from '@hono/auth-js';
import { Hono } from 'hono';
import { verifyAuthRedirect } from '@vyaz/core/server/auth.mjs';
import { attachRouter } from '@vyaz/core/server/router.mjs';
import { attachAPI } from '@vyaz/core/server/api.mjs';
import { pool } from './client.mjs';
import { createUser } from './users.mjs';
import { generateCustomerLink, inspectCustomerLink, revokeCustomerLink } from './customerLinks.mjs';
import { savePaymentIntegration, setPaymentIntegrationActive } from './sitePaymentIntegrations.mjs';
import auth, { hasAccess } from '../server/auth.mjs';
import { configureCustomerAccess, getCustomerAccessPage } from '../server/api/customerAccess.mjs';
import { getCheckout, postPaymentStart } from '../server/api/checkout.mjs';
import getCustomerOrders from '../server/api/customerOrders.mjs';
import { CUSTOMER_ACCESS_PATH, CUSTOMER_CALLBACK_PATH, customerAccessLink } from '../server/authLink.mjs';
import { getPaymentProvider } from '../server/payments/providers.mjs';

after(() => pool.end());

const SESSION_COOKIE = '__Secure-authjs.session-token';
const sessionCookie = (response, name = SESSION_COOKIE) => response.headers.getSetCookie()
    .map((value) => value.split(';', 1)[0])
    .find((value) => value.startsWith(`${name}=`));

test('permanent links issue isolated Auth.js sessions and only associate eligible paid orders', async (t) => {
    if (process.env.RUN_CUSTOMER_LINK_INTEGRATION_TESTS !== '1') return t.skip('Requires an isolated customer link database');
    assert.match(process.env.CUSTOMER_LINK_TEST_DATABASE || '', /test/);
    assert.equal((await pool.query('SELECT current_database()')).rows[0].current_database, process.env.CUSTOMER_LINK_TEST_DATABASE);
    const userIds = [];
    const siteIds = [];
    t.after(async () => {
        await pool.query('DELETE FROM site_memberships WHERE site_id = ANY($1::uuid[])', [siteIds]);
        await pool.query('DELETE FROM pages WHERE site_id = ANY($1::uuid[])', [siteIds]);
        await pool.query('DELETE FROM domains WHERE site_id = ANY($1::uuid[])', [siteIds]);
        await pool.query('DELETE FROM sites WHERE id = ANY($1::uuid[])', [siteIds]);
        await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    });

    const suffix = randomUUID();
    const password = 'customer-link test password';
    const site = async (label, labels) => {
        const slug = `${label}-${suffix}`;
        const { rows: [{ id }] } = await pool.query('INSERT INTO sites (slug, name) VALUES ($1, $1) RETURNING id', [slug]);
        siteIds.push(id);
        const hosts = labels.map((name) => `${name}-${suffix}.example.test`);
        for (const host of hosts) await pool.query('INSERT INTO domains (hostname, site_id) VALUES ($1, $2)', [host, id]);
        return { id, slug, hosts };
    };
    const original = await site('original', ['main', 'alias']);
    const other = await site('other', ['other']);
    const [mainHost, aliasHost] = original.hosts;
    const [otherHost] = other.hosts;
    const { rows: [buyer] } = await pool.query('INSERT INTO users (email) VALUES ($1) RETURNING id, email',
        [`buyer-${suffix}@example.test`]);
    userIds.push(buyer.id);
    const admin = await createUser({ email: `admin-${suffix}@example.test`, password });
    const root = await createUser({ email: `root-${suffix}@example.test`, password, is_superadmin: true });
    userIds.push(admin.id, root.id);
    await pool.query(`INSERT INTO site_memberships (site_id, user_id, role)
        VALUES ($1, $3, 'customer'), ($2, $3, 'customer'), ($1, $4, 'admin'), ($1, $5, 'admin')`,
    [original.id, other.id, buyer.id, admin.id, root.id]);

    const newOrder = async ({ siteId = original.id, candidate = buyer.id, owner = null, email = buyer.email,
        phone = '+79991234567', paid = true } = {}) => {
        const { rows: [{ id }] } = await pool.query(`INSERT INTO orders (site_id, public_token, items_total,
            site_origin, checkout_email, checkout_phone, customer_email, customer_phone, candidate_user_id, user_id, payment_status, paid_at)
            VALUES ($1, $2, 499, $3, $4, $5, $6, '+79990001122', $7, $8, $9, CASE WHEN $9 = 'paid' THEN now() END)
            RETURNING id`, [siteId, randomBytes(32).toString('hex'), `https://${mainHost}`, email, phone,
            buyer.email, candidate, owner, paid ? 'paid' : 'pending']);
        return id;
    };
    const ownership = async (order) => (await pool.query(`SELECT user_id AS owner, candidate_user_id AS candidate
        FROM orders WHERE id = $1`, [order])).rows[0];
    const eligible = await newOrder({ email: buyer.email.toUpperCase() });
    const pending = await newOrder({ paid: false });
    const historical = await newOrder({ candidate: null, email: null });
    const mismatched = await newOrder({ email: 'different@example.test' });
    const assigned = await newOrder({ owner: admin.id });
    const otherSite = await newOrder({ siteId: other.id });

    assert.equal((await inspectCustomerLink(original.id, buyer.id)).status, 'not_issued');
    assert.deepEqual(await generateCustomerLink(original.id, buyer.id, mainHost), { hostname: mainHost });
    const generate = (user, host = mainHost) => generateCustomerLink(original.id, user.id, host, { showLink: true });
    const [buyerLink, repeatedLink] = await Promise.all([generate(buyer), generate(buyer)]);
    assert.equal(buyerLink.token === repeatedLink.token, true);
    assert.equal(await generate(buyer, aliasHost), null);
    const { rows: [storage] } = await pool.query(`SELECT customer_link_hash AS hash, customer_link_encrypted AS encrypted
        FROM site_memberships WHERE site_id = $1 AND user_id = $2`, [original.id, buyer.id]);
    assert.match(storage.hash, /^[a-f0-9]{64}$/);
    assert.match(storage.encrypted, /^encrypted:v1:/);
    assert.equal(JSON.stringify(storage).includes(buyerLink.token), false);
    assert.deepEqual(await inspectCustomerLink(original.id, buyer.id), { hostname: mainHost, status: 'active', revokedAt: null });

    const app = new Hono();
    configureCustomerAccess(app);
    app.use('*', initAuthConfig((c) => ({ ...auth({ c, AUTH_URL: '/auth', CredentialsProvider }), trustHost: true })));
    app.use('/auth/*', authHandler());
    app.get(CUSTOMER_ACCESS_PATH, getCustomerAccessPage);
    const optionalAuth = verifyAuthRedirect(false, { auth });
    app.get('/api/payments/checkout', (c) => optionalAuth(c, () => getCheckout(c)));
    app.post('/api/payments/start', (c) => optionalAuth(c, () => postPaymentStart(c)));
    app.get('/api/customer-orders', (c) => optionalAuth(c, () => getCustomerOrders(c)));
    await attachRouter(app, { auth, hasAccess, AUTH_SIGNIN: '/auth/signin',
        routes: [{ path: '/admin', isPrivate: true, disableSSR: true }] });
    app.get('/admin', (c) => c.text('admin'));
    await attachAPI(app, { API_ROOT: '/api', hasAccess,
        api: [['/site/orders', { private: true }, () => ({ ok: true })]] });

    const request = (host, path, { scheme = 'https', ...options } = {}) => app.request(`${scheme}://${host}${path}`, {
        ...options, headers: { Host: host, ...options.headers },
    });
    const login = async (host, path, credentials, { cookie, scheme = 'https', origin = `${scheme}://${host}`, forwardedHost } = {}) => {
        const csrf = await request(host, '/auth/csrf', { scheme });
        const { csrfToken } = await csrf.json();
        const cookies = csrf.headers.getSetCookie().map((value) => value.split(';', 1)[0]);
        if (cookie) cookies.push(cookie);
        const headers = { Origin: origin, Cookie: cookies.join('; '), 'Content-Type': 'application/x-www-form-urlencoded',
            'X-Auth-Return-Redirect': '1' };
        if (forwardedHost) headers['X-Forwarded-Host'] = forwardedHost;
        const response = await request(host, path, { scheme, method: 'POST', headers,
            body: new URLSearchParams({ ...credentials, csrfToken, callbackUrl: CUSTOMER_ACCESS_PATH }) });
        const { url } = await response.json();
        return { cookie: sessionCookie(response, scheme === 'http' ? 'authjs.session-token' : SESSION_COOKIE),
            code: new URL(url).searchParams.get('code'), url, headers: response.headers };
    };
    const open = (link, host = mainHost, options) => login(host, CUSTOMER_CALLBACK_PATH, { token: link.token }, options);
    const readSession = async (cookie, host = mainHost) =>
        (await request(host, '/auth/session', { headers: { Cookie: cookie } })).json();
    const assertAdmin = async (cookie, expected) => {
        for (const path of ['/admin', '/api/site/orders']) {
            assert.equal((await request(mainHost, path, { headers: { Cookie: cookie } })).status, expected, path);
        }
    };

    const page = await request(mainHost, CUSTOMER_ACCESS_PATH);
    assert.equal(page.headers.get('Cache-Control'), 'no-store');
    assert.match(page.headers.get('Content-Security-Policy'), /default-src 'none'.*frame-ancestors 'none'/);
    const html = await page.text();
    assert.match(html, /history\.replaceState/);
    assert.equal(html.includes(buyerLink.token), false);
    assert.equal((await request('unknown.example.test', CUSTOMER_ACCESS_PATH)).status, 404);
    const unauthorizedOrders = await request(mainHost, '/api/customer-orders');
    assert.equal(unauthorizedOrders.status, 401);
    assert.equal(unauthorizedOrders.headers.get('Cache-Control'), 'no-store');
    const tooLarge = await request(mainHost, CUSTOMER_CALLBACK_PATH, { method: 'POST', body: 'x'.repeat(2049) });
    assert.equal(tooLarge.status, 413);
    assert.equal((await open(buyerLink, mainHost, { origin: `https://${otherHost}` })).cookie, undefined);
    assert.equal((await open(buyerLink, aliasHost)).cookie, undefined);
    assert.equal((await open(buyerLink, otherHost, { forwardedHost: mainHost })).cookie, undefined);
    assert.deepEqual(await ownership(eligible), { owner: null, candidate: buyer.id });

    const { cookie: fullAdmin } = await login(mainHost, '/auth/callback/credentials', { email: admin.email, password });
    assert.ok(fullAdmin);
    const conflict = await open(buyerLink, mainHost, { cookie: fullAdmin });
    assert.equal(conflict.code, 'customer_session_conflict');
    assert.equal(conflict.cookie, undefined);
    assert.deepEqual(await ownership(eligible), { owner: null, candidate: buyer.id });
    await assertAdmin(fullAdmin, 200);

    const adminPending = await newOrder({ candidate: admin.id, email: admin.email });
    const adminLink = await generate(admin);
    const preserved = await open(adminLink, mainHost, { cookie: fullAdmin });
    assert.equal(preserved.code, 'customer_session_preserved');
    assert.equal(preserved.cookie, undefined);
    assert.deepEqual(await ownership(adminPending), { owner: admin.id, candidate: null });
    await assertAdmin(fullAdmin, 200);
    await assertAdmin((await open(adminLink)).cookie, 403);
    await assertAdmin((await open(await generate(root))).cookie, 403);

    await t.test('HTTP is limited to development on the registered localhost hostname and keeps password access separate', async (t) => {
        const previousMode = process.env.NODE_ENV;
        const previousOrigin = process.env.KROY_DEV_ORIGIN;
        t.after(() => {
            if (previousMode === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = previousMode;
            if (previousOrigin === undefined) delete process.env.KROY_DEV_ORIGIN;
            else process.env.KROY_DEV_ORIGIN = previousOrigin;
        });
        const hostname = `local-${suffix}.localhost`;
        const authority = `${hostname}:9147`;
        const origin = new URL(`http://${authority}`);
        const otherAuthority = `unknown-${suffix}.localhost:9147`;
        await pool.query('INSERT INTO domains (hostname, site_id) VALUES ($1, $2)', [hostname, other.id]);
        await pool.query("INSERT INTO site_memberships (site_id, user_id, role) VALUES ($1, $2, 'admin')", [other.id, admin.id]);
        const link = await generateCustomerLink(other.id, admin.id, hostname, { showLink: true });

        process.env.NODE_ENV = 'development';
        process.env.KROY_DEV_ORIGIN = 'http://localhost:8080';
        const url = customerAccessLink(hostname, link.token, origin);
        assert.equal(url.origin, origin.origin);
        assert.equal((await request(authority, url.pathname, { scheme: 'http' })).status, 200);
        assert.equal((await open(link, authority, { scheme: 'http', origin: `http://${hostname}:8080` })).cookie, undefined);
        assert.equal((await open(link, otherAuthority, { scheme: 'http' })).cookie, undefined);
        assert.equal((await open(adminLink, mainHost, { scheme: 'http' })).cookie, undefined);

        const local = await open(link, authority, { scheme: 'http' });
        assert.ok(local.cookie);
        assert.equal(local.url, new URL(CUSTOMER_ACCESS_PATH, origin).href);
        assert.match(local.headers.getSetCookie().find((value) => value.startsWith(local.cookie)), /HttpOnly; SameSite=Lax/i);
        assert.doesNotMatch(local.headers.getSetCookie().find((value) => value.startsWith(local.cookie)), /; Secure|; Domain=/i);
        const asCustomer = (path) => request(authority, path, { scheme: 'http', headers: { Cookie: local.cookie } });
        assert.equal((await (await asCustomer('/auth/session')).json()).user.accessLevel, 'customer');
        assert.equal((await asCustomer('/api/customer-orders')).status, 200);
        assert.equal((await asCustomer('/admin')).status, 403);
        assert.equal((await asCustomer('/api/site/orders')).status, 403);

        const { cookie: full } = await login(authority, '/auth/callback/credentials', { email: admin.email, password }, { scheme: 'http' });
        assert.ok(full);
        const result = await open(link, authority, { scheme: 'http', cookie: full });
        assert.equal(result.code, 'customer_session_preserved');
        assert.equal(result.cookie, undefined);
        assert.equal((await request(authority, '/admin', { scheme: 'http', headers: { Cookie: full } })).status, 200);

        process.env.NODE_ENV = 'production';
        assert.equal(customerAccessLink(hostname, link.token, origin), null);
        assert.equal((await request(authority, CUSTOMER_ACCESS_PATH, { scheme: 'http' })).status, 404);
        for (const host of [authority, mainHost]) {
            const attempt = await open(host === authority ? link : adminLink, host, { scheme: 'http', origin: `https://${host}` });
            assert.equal(attempt.headers.getSetCookie().some((value) => /^(?:__Secure-)?authjs\.session-token=./.test(value)), false);
        }
        const secure = await open(link, authority);
        assert.ok(secure.cookie);
        assert.match(secure.headers.getSetCookie().find((value) => value.startsWith(secure.cookie)), /; Secure(?:;|$)/i);
        assert.equal((await request(authority, '/api/customer-orders', {
            scheme: 'http', headers: { Cookie: secure.cookie },
        })).status, 401);
    });

    const [{ cookie, headers }, { cookie: secondCookie }] = await Promise.all([open(buyerLink), open(buyerLink)]);
    assert.ok(cookie && secondCookie);
    assert.equal(headers.get('Cache-Control'), 'no-store');
    const current = await readSession(cookie);
    assert.equal(current.user.accessLevel, 'customer');
    assert.equal(current.user.id, buyer.id);
    assert.equal(current.user.siteId, original.id);
    assert.equal(current.user.hostname, mainHost);
    assert.equal(current.user.is_superadmin, false);
    assert.equal(JSON.stringify(current).includes(buyerLink.token), false);
    assert.equal(await readSession(cookie, aliasHost), null);
    assert.equal(await readSession(cookie, otherHost), null);
    await assertAdmin(cookie, 403);
    assert.equal((await open(adminLink, mainHost, { cookie })).code, 'customer_session_conflict');
    assert.deepEqual(await ownership(eligible), { owner: buyer.id, candidate: null });
    for (const order of [pending, mismatched, otherSite]) assert.deepEqual(await ownership(order), { owner: null, candidate: buyer.id });
    assert.deepEqual(await ownership(historical), { owner: null, candidate: null });
    assert.deepEqual(await ownership(assigned), { owner: admin.id, candidate: buyer.id });
    await pool.query(`INSERT INTO order_items (order_id, type, name, unit_price, quantity)
        VALUES ($1, 'goods', 'Покупка', 499, 1)`, [eligible]);
    const ownOrders = await request(mainHost, '/api/customer-orders?email=other@example.test', { headers: { Cookie: cookie } });
    assert.equal(ownOrders.headers.get('Cache-Control'), 'no-store');
    const { orders } = await ownOrders.json();
    assert.deepEqual(orders.map((order) => Object.keys(order).sort()),
        [['currency', 'fulfillmentStatus', 'isTest', 'items', 'orderNumber', 'total']]);
    assert.deepEqual(orders[0].items, [{ name: 'Покупка', unitPrice: '499.00', quantity: 1 }]);
    assert.equal((await request(aliasHost, '/api/customer-orders', { headers: { Cookie: cookie } })).status, 401);
    assert.equal((await request(otherHost, '/api/customer-orders', { headers: { Cookie: cookie } })).status, 401);
    const adminOrders = await (await request(mainHost, '/api/customer-orders', { headers: { Cookie: fullAdmin } })).json();
    assert.equal(adminOrders.orders.length, 2);
    const otherAdminOrders = await (await request(otherHost, '/api/customer-orders', { headers: { Cookie: fullAdmin } })).json();
    assert.deepEqual(otherAdminOrders.orders, []);

    const { rows: [product] } = await pool.query(`INSERT INTO products (site_id, name, price, type)
        VALUES ($1, 'Товар', 499, 'goods') RETURNING id`, [original.id]);
    const checkout = `/api/payments/checkout?productId=${product.id}`;
    const checkoutProfile = (await (await request(mainHost, checkout, { headers: { Cookie: cookie } })).json());
    assert.equal(checkoutProfile.email, buyer.email);
    assert.equal(checkoutProfile.phone, '+79991234567');
    const wrongHostProfile = await (await request(aliasHost, checkout, { headers: { Cookie: cookie } })).json();
    assert.equal(wrongHostProfile.email, '');
    assert.equal(wrongHostProfile.phone, '');
    const later = await newOrder({ phone: '+79996668877' });
    assert.ok((await open(buyerLink)).cookie);
    assert.deepEqual(await ownership(later), { owner: buyer.id, candidate: null });
    assert.equal((await (await request(mainHost, checkout, { headers: { Cookie: cookie } })).json()).phone, '+79991234567');

    await savePaymentIntegration(original.id, 'prodamus', { payformDomain: 'merchant.payform.ru', secretKey: 'fixture' });
    await setPaymentIntegrationActive(original.id, 'prodamus', true, getPaymentProvider('prodamus').normalizeSettings);
    t.mock.method(globalThis, 'fetch', async () => new Response('https://payform.ru/test-link/'));
    const start = await request(mainHost, '/api/payments/start', { method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: product.id, email: 'edited@example.test', phone: '+79991230000' }) });
    assert.equal(start.status, 200);
    assert.deepEqual((await pool.query('SELECT user_id FROM orders WHERE site_id = $1 AND checkout_email = $2',
        [original.id, 'edited@example.test'])).rows, [{ user_id: buyer.id }]);

    const signed = await decode({ token: cookie.slice(SESSION_COOKIE.length + 1), secret: process.env.AUTH_SECRET, salt: SESSION_COOKIE });
    const expired = await encode({ token: { ...signed, customerExpiresAt: Date.now() - 1 }, secret: process.env.AUTH_SECRET, salt: SESSION_COOKIE });
    assert.equal(await readSession(`${SESSION_COOKIE}=${expired}`), null);
    await pool.query("UPDATE users SET status = 'blocked' WHERE id = $1", [buyer.id]);
    assert.equal((await open(buyerLink)).cookie, undefined);
    assert.equal(await readSession(cookie), null);
    assert.equal((await inspectCustomerLink(original.id, buyer.id)).status, 'inactive');
    await pool.query("UPDATE users SET status = 'active', session_version = session_version + 1 WHERE id = $1", [buyer.id]);
    assert.equal(await readSession(cookie), null);
    const refreshed = (await open(buyerLink)).cookie;
    assert.ok(refreshed);

    await pool.query('UPDATE domains SET site_id = $2 WHERE hostname = $1', [mainHost, other.id]);
    assert.equal(await readSession(refreshed), null);
    assert.equal((await request(mainHost, '/api/customer-orders', { headers: { Cookie: refreshed } })).status, 401);
    assert.equal((await open(buyerLink)).cookie, undefined);
    await pool.query('UPDATE domains SET site_id = $2 WHERE hostname = $1', [mainHost, original.id]);
    assert.ok((await readSession(refreshed)).user);
    const separateLink = await generateCustomerLink(other.id, buyer.id, otherHost, { showLink: true });
    const separateSession = (await open(separateLink, otherHost)).cookie;
    assert.ok(separateSession);
    assert.equal(await revokeCustomerLink(original.id, buyer.id), true);
    assert.equal(await revokeCustomerLink(original.id, buyer.id), false);
    assert.equal((await inspectCustomerLink(original.id, buyer.id)).status, 'revoked');
    assert.equal(await readSession(refreshed), null);
    assert.equal((await readSession(separateSession, otherHost)).user.siteId, other.id);
    assert.equal((await open(buyerLink)).cookie, undefined);
    assert.equal(await generate(buyer, aliasHost), null);
    const replacement = await generate(buyer);
    assert.equal(replacement.token === buyerLink.token, false);
    assert.equal((await open(buyerLink)).cookie, undefined);
    const replacementSession = (await open(replacement)).cookie;
    assert.ok(replacementSession);
    await pool.query('UPDATE users SET email = $2 WHERE id = $1', [buyer.id, `changed-${suffix}@example.test`]);
    assert.equal(await readSession(replacementSession), null);
    assert.equal((await open(replacement)).cookie, undefined);
    await pool.query('UPDATE users SET email = $2 WHERE id = $1', [buyer.id, buyer.email]);
    await pool.query('DELETE FROM site_memberships WHERE site_id = $1 AND user_id = $2', [original.id, buyer.id]);
    assert.equal(await readSession(replacementSession), null);
    await assertAdmin(fullAdmin, 200);
});
