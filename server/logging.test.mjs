import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { attachAPI } from '@vyaz/core/server/api.mjs';
import { pool } from '../db/client.mjs';
import { withApiDiagnostics } from './apiDiagnostics.mjs';
import { configureHttpLogging } from './httpLogging.mjs';
import { configureHealth } from './health.mjs';
import { createLogger, logger, setRequestLogContext, withRequestLogContext } from './logger.mjs';
import { EmailDeliveryError } from './notifications/email.mjs';
import { dispatchOrderNotifications, setOrderNotificationTransport } from './notifications/orders.mjs';
import { createProdamusPaymentLink } from './payments/prodamus.mjs';

function capture(options = {}) {
    const stdout = [];
    const stderr = [];
    const log = createLogger({
        development: false,
        level: 'info',
        stdout: { write: (line) => stdout.push(line) },
        stderr: { write: (line) => stderr.push(line) },
        ...options,
    });
    return { log, stdout, stderr };
}

test('LOG_LEVEL filters records, with separate streams and readable development output', (t) => {
    const previousLevel = process.env.LOG_LEVEL;
    process.env.LOG_LEVEL = 'warn';
    t.after(() => {
        if (previousLevel === undefined) delete process.env.LOG_LEVEL;
        else process.env.LOG_LEVEL = previousLevel;
    });
    const production = capture({ level: undefined });
    production.log.info('below threshold');
    production.log.warn('check configuration');
    production.log.error('failed to start');
    assert.deepEqual(production.stdout.map((line) => JSON.parse(line).msg), ['check configuration']);
    assert.deepEqual(production.stderr.map((line) => JSON.parse(line).msg), ['failed to start']);

    const development = capture({ development: true, level: 'debug' });
    development.log.child({ module: 'test' }).debug('debug event');
    development.log.fatal('fatal event');
    assert.match(development.stdout.join(''), /DEBUG.*debug event/);
    assert.match(development.stderr.join(''), /FATAL.*fatal event/);
});

test('structured records, child bindings, and exception causes are sanitized before writing', () => {
    const { log, stderr } = capture();
    const child = log.child({ module: 'test', settings: { secret_key: 'MERCHANT_KEY_VALUE' } })
        .child({ extra: [{ accessToken: 'CHILD_TOKEN_VALUE' }] });
    const cause = new Error('Rejected URL https://user:URL_PASSWORD@payform.ru/PAYMENT_LINK_VALUE');
    const error = new Error('Failed to parse provider response', { cause });
    withRequestLogContext({ requestId: 'request-1', credentials: { user: 'CREDENTIAL_VALUE' } }, () => {
        child.error({
            err: error,
            nested: { events: [{ Cookie: 'COOKIE_VALUE', Authorization: 'AUTH_HEADER_VALUE', payment_token: 'PAYMENT_TOKEN_VALUE' }] },
        }, 'Authorization: %s %s', 'Bearer', 'BEARER_VALUE');
    });

    const output = stderr.join('');
    assert.doesNotMatch(output, /MERCHANT_KEY_VALUE|CHILD_TOKEN_VALUE|URL_PASSWORD|PAYMENT_LINK_VALUE|CREDENTIAL_VALUE|COOKIE_VALUE|AUTH_HEADER_VALUE|PAYMENT_TOKEN_VALUE|BEARER_VALUE/);
    const entry = JSON.parse(output);
    assert.equal(entry.module, 'test');
    assert.equal(entry.requestId, 'request-1');
    assert.equal(entry.settings.secret_key, '[redacted]');
    assert.equal(entry.extra[0].accessToken, '[redacted]');
    assert.equal(entry.err.message, error.message);
    assert.equal(entry.err.stack, error.stack);
    assert.equal(entry.err.cause.message, 'Rejected URL [redacted]');
    assert.match(entry.err.cause.stack, /\n\s+at /);
});

test('Hono logs route templates and isolates request context, including across asynchronous handlers', async () => {
    const { log, stdout, stderr } = capture();
    const app = new Hono();
    configureHttpLogging(app, log);
    let releaseFirst;
    const secondFinished = new Promise((resolve) => { releaseFirst = resolve; });
    async function readOrder(c) {
        if (c.req.param('token') === 'FIRST_PAYMENT_TOKEN') {
            setRequestLogContext({ siteId: 'site-one' });
            await secondFinished;
        } else {
            setRequestLogContext({ siteId: 'site-two' });
            releaseFirst();
        }
        return c.json({ ok: true });
    }
    await attachAPI(app, {
        API_ROOT: '/api',
        api: [
            ['/payments/orders/:token', {}, withApiDiagnostics(readOrder, '/payments/orders/:token')],
            ['/failure', {}, withApiDiagnostics(() => { throw new Error('API operation failed'); }, '/failure')],
        ],
    });
    app.get('/unexpected', () => { throw new Error('Operation failed', { cause: new Error('Root cause') }); });
    app.get('/expected', () => { throw new HTTPException(418, { message: 'Keep this response' }); });

    const [first, second] = await Promise.all([
        app.request('/api/payments/orders/FIRST_PAYMENT_TOKEN?token=QUERY_VALUE', { headers: {
            'X-Request-ID': 'UNTRUSTED_REQUEST_ID', Cookie: 'COOKIE_VALUE', Authorization: 'AUTH_HEADER_VALUE',
        } }),
        app.request('/api/payments/orders/SECOND_PAYMENT_TOKEN'),
    ]);
    assert.deepEqual(await first.json(), { ok: true });
    assert.deepEqual(await second.json(), { ok: true });
    const completed = new Map(stdout.map((line) => JSON.parse(line)).map((entry) => [entry.requestId, entry]));
    for (const [res, siteId] of [[first, 'site-one'], [second, 'site-two']]) {
        const requestId = res.headers.get('X-Request-ID');
        assert.match(requestId, /^[a-f\d-]{36}$/);
        const entry = completed.get(requestId);
        assert.equal(entry.siteId, siteId);
        assert.equal(entry.method, 'GET');
        assert.equal(entry.route, '/api/payments/orders/:token');
        assert.equal(entry.operation, 'readOrder');
        assert.equal(entry.status, 200);
        assert.ok(entry.durationMs >= 0);
    }
    assert.equal(completed.size, 2);
    assert.doesNotMatch(stdout.join(''), /FIRST_PAYMENT_TOKEN|SECOND_PAYMENT_TOKEN|QUERY_VALUE|UNTRUSTED_REQUEST_ID|COOKIE_VALUE|AUTH_HEADER_VALUE/);

    const rejected = await app.request('/unexpected');
    assert.equal(rejected.status, 500);
    assert.equal(await rejected.text(), 'Internal Server Error');
    const exception = stderr.map((line) => JSON.parse(line)).find((entry) => entry.err);
    assert.equal(exception.requestId, rejected.headers.get('X-Request-ID'));
    assert.equal(exception.err.message, 'Operation failed');
    assert.equal(exception.err.cause.message, 'Root cause');
    const expected = await app.request('/expected');
    assert.equal(expected.status, 418);
    assert.equal(await expected.text(), 'Keep this response');
    const apiFailure = await app.request('/api/failure');
    assert.equal(apiFailure.status, 500);
    assert.deepEqual(await apiFailure.json(), { error: 'Internal server error' });
});

test('health responds without site middleware, skips success logs and logs failures', async (t) => {
    const { log, stdout, stderr } = capture();
    const app = new Hono();
    let fail = false;
    configureHttpLogging(app, log);
    app.use('/health', async (c, next) => {
        if (fail) throw new Error('Health check failed');
        await next();
    });
    configureHealth(app);
    const downstream = t.mock.fn(() => new Response(null, { status: 401 }));
    app.use('*', downstream);

    const response = await app.request('http://unknown.example.test/health');
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'OK');
    assert.equal(downstream.mock.callCount(), 0);
    assert.equal(stdout.length, 0);
    assert.equal(stderr.length, 0);

    fail = true;
    assert.equal((await app.request('/health')).status, 500);
    assert.match(stderr.join(''), /Health check failed/);
});

test('PF2 logs sanitized provider rejections with request, site, and operation context', async (t) => {
    const lines = [];
    const previousLevel = logger.level;
    logger.level = 'info';
    t.after(() => { logger.level = previousLevel; });
    t.mock.method(process.stderr, 'write', (line) => { lines.push(line); return true; });
    const fetch = t.mock.method(globalThis, 'fetch', async (requestUrl) => {
        const signature = new URL(requestUrl).searchParams.get('signature');
        return Response.json({
            error: {
                code: 'PROVIDER_UNKNOWN_67',
                message: 'The current account must enable invoice links.',
                details: { 'products[0][price]': 'Amount needs a decimal point', customer_email: 'customer@example.org' },
            },
            unexpected: [{ note: `Echo merchant-key ${signature.toUpperCase()} RETURN_TOKEN Jane Buyer and +1 (202) 555-0123`,
                customer_name: 'Jane Buyer', upstream: requestUrl }],
            token: 'ECHOED_PROVIDER_TOKEN',
        }, { status: 400 });
    });
    const createLink = () => withRequestLogContext({ requestId: 'payment-request' }, () => createProdamusPaymentLink(
        { id: 'product', name: 'Service', price: 10, type: 'service' },
        { payformDomain: 'merchant.payform.ru', secretKey: 'merchant-key', pf2: true },
        '', { id: 'order-1', siteId: 'site-1', returnUrl: 'https://example.org/?oysite_order=RETURN_TOKEN' },
    ));
    const publicError = { message: 'Не удалось начать оплату. Попробуйте позже.', status: 502 };
    await assert.rejects(createLink(), publicError);

    const output = lines.join('');
    assert.match(output, /Prodamus payment link failed/);
    for (const safe of [
        'payment-request', 'site-1', 'createProdamusPaymentLink', 'pf2', 'providerStatus', '400', 'providerDiagnostics',
        'PROVIDER_UNKNOWN_67', 'The current account must enable invoice links.', 'Amount needs a decimal point', 'unexpected',
    ]) {
        assert.ok(output.includes(safe), `Expected ${safe} in provider log`);
    }
    assert.doesNotMatch(output, /[a-f\d]{64}|ECHOED_PROVIDER_TOKEN|RETURN_TOKEN|merchant-key|customer@example\.org|Jane Buyer|555-0123|merchant\.payform\.ru\/\?do=link/i);

    lines.length = 0;
    fetch.mock.mockImplementation(async () => new Response('{"invalid": NOT_JSON_PRIVATE_EXCERPT}', { status: 400 }));
    await assert.rejects(createLink(), publicError);
    assert.match(lines.join(''), /jsonParseFailed.*true/);
    assert.doesNotMatch(lines.join(''), /NOT_JSON_PRIVATE_EXCERPT/);
});

test('notification logs use the queued order site rather than the webhook site that woke the dispatcher', async (t) => {
    const lines = [];
    t.mock.method(process.stderr, 'write', (line) => { lines.push(line); return true; });
    const pending = [{
        id: 'notice-1', site_id: 'queue-site', order_id: 'queued-order',
        payload: { siteName: 'Store', orderId: 'queued-order', items: [] },
    }];
    t.mock.method(pool, 'connect', async () => ({
        async query(sql) { return { rows: sql.includes('FROM order_notifications') ? pending.splice(0, 1) : [] }; },
        on() {},
        off() {},
        release() {},
    }));
    setOrderNotificationTransport(async () => { throw new EmailDeliveryError('SMTP send failed'); });
    t.after(() => setOrderNotificationTransport(null));
    const previousLevel = logger.level;
    logger.level = 'info';
    t.after(() => { logger.level = previousLevel; });

    await withRequestLogContext({ requestId: 'webhook-request', siteId: 'webhook-site' }, dispatchOrderNotifications);
    const output = lines.join('');
    assert.match(output, /sendOrderNotification/);
    assert.match(output, /queue-site/);
    assert.match(output, /queued-order/);
    assert.doesNotMatch(output, /webhook-request|webhook-site/);
});
