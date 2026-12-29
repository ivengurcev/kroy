import assert from 'node:assert/strict';
import test from 'node:test';
import { encode } from '@auth/core/jwt';
import { initAuthConfig } from '@hono/auth-js';
import { verifyAuthRedirect } from '@vyaz/core/server/auth.mjs';
import { Hono } from 'hono';
import { pool } from '../../db/client.mjs';
import auth from '../auth.mjs';
import { getCheckout, getPaymentStatus, postPaymentStart } from './checkout.mjs';

const productId = '11111111-1111-4111-8111-111111111111';
const product = { id: productId, name: 'Database position', price: '987.65', type: 'service', site_id: 'site-a', status: 'published' };
const integration = { provider: 'prodamus', settings: { payformDomain: 'example.payform.ru', secretKey: 'PRIVATE_MERCHANT_KEY' }, is_active: true };
const contacts = { email: 'Buyer@example.test', phone: '+7 (999) 123-45-67' };
const requestBody = { productId, ...contacts };
function context(body = requestBody, hostname = 'a.localhost') {
    const raw = new Request(`https://${hostname}/api/payments/start`, {
        method: 'POST', headers: { Host: hostname, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return {
        req: { raw, url: raw.url, header: (name) => raw.headers.get(name) }, get() {},
        json(value, status = 200, headers) { return { value, status, headers }; },
    };
}
function fixture(t, { item = product, active = integration, sys = 'PRIVATE_PLATFORM_SYS', user, onOrder } = {}) {
    const previous = process.env.PRODAMUS_SYS;
    if (sys === undefined || sys === null) delete process.env.PRODAMUS_SYS;
    else process.env.PRODAMUS_SYS = sys;
    t.after(() => { if (previous === undefined) delete process.env.PRODAMUS_SYS; else process.env.PRODAMUS_SYS = previous; });
    async function query(sql, values) {
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return {};
        if (sql.includes('INSERT INTO orders')) {
            onOrder?.(values);
            return { rows: [{ id: productId, token: 'a'.repeat(64) }] };
        }
        if (sql.includes('INSERT INTO order_items') || sql.includes('INSERT INTO payments')) return {};
        if (sql.includes('FROM sites s')) return { rows: [{ id: values[0] === 'a.localhost' ? 'site-a' : 'site-b', hostname: values[0] }] };
        if (sql.includes('FROM products')) {
            assert.match(sql, /WHERE site_id = \$1 AND id = \$2 AND status = 'published'/);
            return { rows: item && item.site_id === values[0] && item.id === values[1] && item.status === 'published' ? [item] : [] };
        }
        if (sql.includes('FROM users')) {
            assert.deepEqual(values, [user.id, user.email, 0]);
            return { rows: [user] };
        }
        assert.match(sql, /FROM site_payment_integrations WHERE site_id = \$1 AND is_active/);
        return { rows: active ? [active] : [] };
    }
    t.mock.method(pool, 'query', query);
    t.mock.method(pool, 'connect', async () => ({ query, release() {} }));
}

test('pays a published current-site position, saves supplied contacts and prefills PF1', async (t) => {
    for (const type of ['service', 'goods']) {
        fixture(t, { item: { ...product, type }, onOrder: (values) => {
            assert.deepEqual(values.slice(5), [undefined, contacts.email, '+79991234567']);
        } });
        t.mock.method(globalThis, 'fetch', async (url, options) => {
            const form = new URLSearchParams(options.body);
            assert.equal(form.get('products[0][name]'), 'Database position');
            assert.equal(form.get('products[0][price]'), '987.65');
            assert.equal(form.get('products[0][type]'), type);
            assert.equal(form.get('products[0][sku]'), productId);
            assert.equal(form.get('order_id'), productId);
            assert.equal(form.get('customer_email'), contacts.email);
            assert.equal(form.get('customer_phone'), '+79991234567');
            assert.equal(form.get('urlSuccess'), `https://a.localhost/?oysite_order=${'a'.repeat(64)}`);
            assert.equal(form.has('urlNotification'), false);
            return new Response('https://payform.ru/valid/');
        });
        assert.equal((await getPaymentStatus(context())).value.enabled, true);
        const response = await postPaymentStart(context());
        assert.equal(response.status, 200);
        assert.deepEqual(response.value, { url: 'https://payform.ru/valid/' });
        assert.equal(response.headers['Cache-Control'], 'no-store');
        assert.doesNotMatch(JSON.stringify(response), /PRIVATE_|signature/);
    }
});

test('stores the browser origin of a localhost checkout behind the development proxy', async (t) => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    t.after(() => {
        if (previous === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previous;
    });
    const origin = 'http://a.localhost:9147';
    fixture(t, { onOrder: (values) => assert.equal(values[4], origin) });
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        assert.equal(new URLSearchParams(options.body).get('urlSuccess'), `${origin}/?oysite_order=${'a'.repeat(64)}`);
        return new Response('https://payform.ru/valid/');
    });
    const c = context(requestBody, 'a.localhost:9147');
    c.req.raw.headers.set('X-Forwarded-Proto', 'http');
    assert.equal((await postPaymentStart(c)).status, 200);
});

test('refuses unavailable configurations without active provider or secret', async (t) => {
    for (const options of [
        { active: null }, { active: { ...integration, settings: { payformDomain: 'example.payform.ru' } } },
        { active: { ...integration, provider: 'unknown' } },
        { active: { ...integration, settings: { ...integration.settings, pf2: true, testMode: true } } },
        { active: { ...integration, settings: { ...integration.settings, payformDomain: '127.0.0.1' } } },
    ]) {
        fixture(t, options);
        t.mock.method(globalThis, 'fetch', () => { assert.fail('Unavailable checkout must not call Prodamus'); });
        assert.equal((await getPaymentStatus(context())).value.enabled, false);
        assert.equal((await postPaymentStart(context())).status, 503);
    }
});

test('PF2 checkout sends the stored price server-side and returns only the short link without caching', async (t) => {
    const active = { ...integration, settings: { ...integration.settings, pf2: true } };
    fixture(t, { active, sys: null });
    const shortLink = 'https://tiny.payform.ru/Ab12/';
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(shortLink));
    assert.equal((await getPaymentStatus(context())).value.enabled, true);
    const response = await postPaymentStart(context());
    assert.equal(response.status, 200);
    assert.equal(response.headers['Cache-Control'], 'no-store');
    assert.deepEqual(response.value, { url: shortLink });
    const [requestUrl, options] = fetch.mock.calls[0].arguments;
    const url = new URL(requestUrl);
    assert.equal(options.method, 'GET');
    assert.equal(url.hostname, integration.settings.payformDomain);
    assert.equal(url.searchParams.get('do'), 'link');
    assert.equal(url.searchParams.get('products[0][price]'), product.price);
    assert.equal(url.searchParams.get('customer_email'), contacts.email);
    assert.equal(url.searchParams.get('customer_phone'), '+79991234567');
    assert.match(url.searchParams.get('signature'), /^[a-f0-9]{64}$/);
    assert.equal(url.searchParams.has('sys'), false);
    assert.ok(!url.href.includes(integration.settings.secretKey));
    fixture(t, { active, item: { ...product, price: '0.00' } });
    assert.equal((await postPaymentStart(context())).status, 400);
    assert.equal(fetch.mock.callCount(), 1);
});

test('an independent merchant can create an order without a platform sys', async (t) => {
    fixture(t, { sys: null });
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        const form = new URLSearchParams(options.body);
        assert.equal(form.has('sys'), false);
        assert.equal(form.get('order_id'), productId);
        return new Response('https://payform.ru/independent/');
    });
    assert.equal((await getPaymentStatus(context())).value.enabled, true);
    assert.equal((await postPaymentStart(context())).status, 200);
});

test('hidden, missing and other-site products cannot be paid and zero/invalid prices are rejected', async (t) => {
    for (const [item, host, status] of [
        [{ ...product, status: 'hidden' }, 'a.localhost', 404], [null, 'a.localhost', 404],
        [product, 'b.localhost', 404], [{ ...product, price: '0.00' }, 'a.localhost', 400],
        [{ ...product, price: 'NaN' }, 'a.localhost', 400],
    ]) {
        fixture(t, { item });
        t.mock.method(globalThis, 'fetch', () => { assert.fail('Invalid product must not reach Prodamus'); });
        assert.equal((await postPaymentStart(context(requestBody, host))).status, status);
    }
});

test('rejects price/name/type/domain overrides and malformed requests before database access', async (t) => {
    t.mock.method(pool, 'query', () => { assert.fail('Invalid request must not query database'); });
    for (const key of ['price', 'name', 'type', 'payformDomain', 'quantity', 'secretKey', 'sys', 'userId']) {
        assert.equal((await postPaymentStart(context({ productId, [key]: 'tampered' }))).status, 400);
    }
    for (const body of [{}, [], { productId: 'not-an-id' }]) assert.equal((await postPaymentStart(context(body))).status, 400);
});

test('only a validated Auth.js session reveals its contacts and sets order ownership', async (t) => {
    const user = { id: '22222222-2222-4222-8222-222222222222', email: 'account@example.test', phone: '+79996665544' };
    const orders = [];
    fixture(t, { user, onOrder: (values) => orders.push(values.slice(5)) });
    const previous = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = 'checkout-auth-test-only';
    t.after(() => {
        if (previous === undefined) delete process.env.AUTH_SECRET;
        else process.env.AUTH_SECRET = previous;
    });
    const config = auth({
        AUTH_URL: '/auth', CredentialsProvider: (options) => ({ ...options, type: 'credentials', id: 'credentials' }),
    });
    const app = new Hono();
    app.use('*', initAuthConfig(() => ({ ...config, trustHost: true })));
    const optionalAuth = verifyAuthRedirect(false, { auth });
    app.get('/api/payments/checkout', (c) => optionalAuth(c, () => getCheckout(c)));
    app.post('/api/payments/start', (c) => optionalAuth(c, () => postPaymentStart(c)));
    const cookieName = '__Secure-authjs.session-token';
    const encoded = await encode({
        token: { id: user.id, email: user.email, accessLevel: 'full', sessionVersion: 0 },
        secret: config.secret, salt: cookieName,
    });
    const headers = { Host: 'a.localhost', 'Content-Type': 'application/json' };
    const authenticated = { ...headers, Cookie: `${cookieName}=${encoded}` };
    const origin = 'https://a.localhost';
    const checkout = `${origin}/api/payments/checkout?productId=${productId}&email=${encodeURIComponent(user.email)}`;
    const anonymous = await app.request(checkout, { headers });
    assert.deepEqual(await anonymous.json(), { name: product.name, price: product.price, currency: 'RUB', email: '', phone: '' });
    const prefilled = await app.request(checkout, { headers: authenticated });
    assert.equal(prefilled.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await prefilled.json(), {
        name: product.name, price: product.price, currency: 'RUB', email: user.email, phone: user.phone,
    });
    const post = (body, requestHeaders) => app.request(`${origin}/api/payments/start`, {
        method: 'POST', body: JSON.stringify(body), headers: requestHeaders,
    });
    assert.equal((await post({ productId }, headers)).status, 400);
    assert.equal((await post({ ...requestBody, phone: 'wrong' }, headers)).status, 400);
    assert.equal(orders.length, 0);
    t.mock.method(globalThis, 'fetch', async () => new Response('https://payform.ru/valid/'));
    assert.equal((await post(requestBody, authenticated)).status, 200);
    assert.deepEqual(orders[0], [user.id, contacts.email, '+79991234567']);
    assert.equal((await post({ productId }, authenticated)).status, 200);
    assert.deepEqual(orders[1], [user.id, user.email, user.phone]);
});

test('provider and internal failures never expose secrets, signatures or upstream details', async (t) => {
    fixture(t);
    t.mock.method(globalThis, 'fetch', async () => new Response('PRIVATE_UPSTREAM_DETAIL', { status: 500 }));
    const failed = await postPaymentStart(context());
    assert.equal(failed.status, 502);
    assert.doesNotMatch(JSON.stringify(failed), /PRIVATE_|signature/);
    t.mock.method(pool, 'query', async () => { throw new Error('PRIVATE_DATABASE_DETAIL'); });
    t.mock.method(console, 'error', () => {});
    assert.equal((await postPaymentStart(context())).status, 500);
    assert.equal((await getPaymentStatus(context())).status, 500);
});
