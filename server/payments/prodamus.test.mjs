import assert from 'node:assert/strict';
import test from 'node:test';
import { signProdamusRequest, createProdamusPaymentLink } from './prodamus.mjs';

const product = { id: '11111111-1111-4111-8111-111111111111', name: 'Услуга / товар', price: '123.45', type: 'service' };
const settings = { payformDomain: 'example.payform.ru', secretKey: 'test-merchant-secret' };

test('signature matches an independent HMAC vector with recursive key sorting, string values, Unicode and escaped slash', () => {
    const data = { sys: 'oysite-test', products: [{ type: 'service', sku: product.id, quantity: 1, price: product.price, name: product.name }], do: 'link', currency: 'rub' };
    const snapshot = JSON.stringify(data);
    assert.equal(signProdamusRequest(data, settings.secretKey), '208212317bbb0fac8430d33fa5432c77952870c863a1293376e4c194c178732d');
    assert.equal(JSON.stringify(data), snapshot);
});

test('signs the official PF2 JavaScript example payload like the published HmacHelper', () => {
    const data = {
        order_id: 'TEST-1001', customer_phone: '+79998887755', customer_email: 'test@example.com',
        products: [{ name: 'Обучающие материалы', price: '2000', quantity: '1' }],
        do: 'link', urlReturn: 'https://merchant.ru/return', urlSuccess: 'https://merchant.ru/success',
        urlNotification: 'https://merchant.ru/api/prodamus/webhook',
    };
    // Both digests were generated with the PF2 documentation's downloadable hmac.js and this fixture key.
    const key = 'pf2-example-local-key';
    assert.equal(signProdamusRequest(data, key), '015e430d7213b714eadb9020ad77ba4c5e8714df9fe6511a64b6a1c1f0df4532');
    assert.equal(signProdamusRequest({ data: [false, true, null, 1] }, key),
        '781925d39a6daed517b058ebd02a735c114418b2757230646b82c333070dba19');
});

test('PF2 requests the short link server-side with a signed GET and the documented fields', async (t) => {
    const shortLink = 'https://tiny.payform.ru/Ab12/';
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(`${shortLink}\r\n`, {
        headers: { 'Content-Type': 'text/plain' },
    }));
    const pf2Settings = { ...settings, secretKey: 'pf2-example-local-key', pf2: true };
    const order = { id: product.id, returnUrl: 'https://shop.example/?oysite_order=token' };
    assert.equal(await createProdamusPaymentLink(product, pf2Settings, undefined, order), shortLink);
    const [requestUrl, options] = fetch.mock.calls[0].arguments;
    const url = new URL(requestUrl);
    assert.equal(url.origin + url.pathname, 'https://example.payform.ru/');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.body, undefined);
    assert.deepEqual(Object.fromEntries(url.searchParams), {
        do: 'link', currency: 'rub', order_id: order.id, urlReturn: order.returnUrl, urlSuccess: order.returnUrl,
        'products[0][name]': product.name, 'products[0][price]': product.price, 'products[0][quantity]': '1',
        signature: 'ae57028e99f99df6bfe2545f0c04e4b6cc985faba851b15bb57b9381f6d3afb4',
    });
    assert.ok(!url.href.includes(pf2Settings.secretKey));
    assert.equal(await createProdamusPaymentLink(product, pf2Settings, ' assigned-code ', order), shortLink);
    const configured = new URL(fetch.mock.calls[1].arguments[0]);
    assert.equal(configured.searchParams.get('sys'), 'assigned-code');
    assert.notEqual(configured.searchParams.get('signature'), url.searchParams.get('signature'));
    await assert.rejects(createProdamusPaymentLink(product, { ...pf2Settings, testMode: true }, undefined, order), { status: 503 });
    await assert.rejects(createProdamusPaymentLink(product, { ...pf2Settings, payformDomain: 'example.org' }, undefined, order), { status: 503 });
    assert.equal(fetch.mock.callCount(), 2);

    const customerPhone = '+79998887755';
    const customerEmail = 'test+pf2@example.com';
    for (const [index, email] of [undefined, customerEmail].entries()) {
        assert.equal(await createProdamusPaymentLink(product, pf2Settings, undefined, order, {
            customerPhone, customerEmail: email,
        }), shortLink);
        const contactRequest = new URL(fetch.mock.calls[index + 2].arguments[0]);
        assert.equal(contactRequest.searchParams.get('customer_phone'), customerPhone);
        assert.equal(contactRequest.searchParams.get('customer_email'), email ?? null);
        assert.equal(contactRequest.searchParams.get('signature'), signProdamusRequest({
            do: 'link', currency: 'rub', order_id: order.id, urlReturn: order.returnUrl, urlSuccess: order.returnUrl,
            products: [{ name: product.name, price: product.price, quantity: 1 }],
            customer_phone: customerPhone, ...(email ? { customer_email: email } : {}),
        }, pf2Settings.secretKey));
    }
});

test('posts exactly one signed position as documented form fields and returns a validated short link', async (t) => {
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, 'https://example.payform.ru/');
        assert.equal(options.method, 'POST');
        assert.equal(options.redirect, 'error');
        assert.ok(options.signal instanceof AbortSignal);
        assert.equal(options.headers['Content-Type'], 'application/x-www-form-urlencoded');
        const body = new URLSearchParams(options.body);
        assert.deepEqual(Object.fromEntries(body), {
            do: 'link', sys: 'oysite-test', currency: 'rub',
            'products[0][name]': product.name, 'products[0][price]': '123.45',
            'products[0][quantity]': '1', 'products[0][sku]': product.id, 'products[0][type]': 'service',
            signature: '208212317bbb0fac8430d33fa5432c77952870c863a1293376e4c194c178732d',
        });
        assert.equal(body.has('customer_email'), false);
        assert.equal(body.has('customer_phone'), false);
        assert.equal(String(options.body).includes(settings.secretKey), false);
        return new Response('https://payform.ru/Ab12/\n');
    });
    assert.equal(await createProdamusPaymentLink(product, settings, 'oysite-test', null, {
        customerPhone: '+79998887755', customerEmail: 'test@example.com',
    }), 'https://payform.ru/Ab12/');
});

test('rejects unsafe request destinations before HTTP and refuses redirects, invalid links, errors and oversized responses', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => { assert.fail('Unsafe destination must not be requested'); });
    await assert.rejects(createProdamusPaymentLink(product, { ...settings, payformDomain: '127.0.0.1' }, 'sys'));
    for (const response of [
        new Response('', { status: 302, headers: { Location: 'http://127.0.0.1/' } }),
        new Response('PRIVATE_INTERNAL_DETAIL', { status: 500 }),
        new Response('https://evil.com/pay'), new Response('not a link'), new Response('x'.repeat(5000)),
        new Response('https://payform.ru/pay?signature=PRIVATE_SIGNATURE'),
        new Response(`https://payform.ru/${settings.secretKey}/`),
    ]) {
        t.mock.method(globalThis, 'fetch', async () => response);
        await assert.rejects(createProdamusPaymentLink(product, settings, 'sys'), (error) => {
            assert.equal(error.status, 502);
            assert.doesNotMatch(error.message, /PRIVATE_|test-merchant-secret/);
            return true;
        });
    }
});

test('timeout and connection failures produce safe errors without upstream details', async (t) => {
    for (const [name, status] of [['TimeoutError', 504], ['AbortError', 504], ['TypeError', 502]]) {
        t.mock.method(globalThis, 'fetch', async () => { const error = new Error('PRIVATE_SENTINEL'); error.name = name; throw error; });
        for (const pf2 of [false, true]) {
            await assert.rejects(createProdamusPaymentLink(product, { ...settings, pf2 }, 'sys'), (error) => error.status === status && !error.message.includes('PRIVATE_SENTINEL'));
        }
    }
});

test('PF2 rejects oversized responses, unrelated hosts, and a short link containing the signed request signature', async (t) => {
    const pf2Settings = { ...settings, pf2: true };
    for (const body of ['x'.repeat(4097), 'https://tiny.payform.ru.evil.example/Ab12/']) {
        t.mock.method(globalThis, 'fetch', async () => new Response(body));
        await assert.rejects(createProdamusPaymentLink(product, pf2Settings), { status: 502 });
    }
    t.mock.method(globalThis, 'fetch', async (requestUrl) => {
        const signature = new URL(requestUrl).searchParams.get('signature');
        return new Response(`https://tiny.payform.ru/${signature}/`);
    });
    await assert.rejects(createProdamusPaymentLink(product, pf2Settings), { status: 502 });
});

test('does not return a request signature hidden in percent-encoded payment URL data', async (t) => {
    const signature = '208212317bbb0fac8430d33fa5432c77952870c863a1293376e4c194c178732d';
    const encoded = [...signature].map((character) => `%${character.charCodeAt(0).toString(16)}`).join('');
    t.mock.method(globalThis, 'fetch', async () => new Response(`https://payform.ru/payment?token=${encoded}`));
    await assert.rejects(createProdamusPaymentLink(product, settings, 'oysite-test'), (error) => error.status === 502);
});
