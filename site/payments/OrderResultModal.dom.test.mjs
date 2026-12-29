import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { act, createElement, Fragment } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const bundle = new URL(`.order-result-${randomUUID()}.mjs`, import.meta.url);
const token = 'a'.repeat(64);
const orderNumber = '100003';
const pending = { orderNumber, paymentStatus: 'pending', fulfillmentStatus: 'pending' };
let Modal;
let OrderResultModal;
let modalCss;

before(async () => {
    const result = await build({
        stdin: {
            contents: `
                export { default as Modal } from './site/components/Modal.jsx';
                export { default as OrderResultModal } from './site/payments/OrderResultModal.jsx';
            `,
            resolveDir: new URL('../..', import.meta.url).pathname,
        },
        bundle: true, write: false, outfile: bundle.pathname, packages: 'external',
        format: 'esm', platform: 'node', jsx: 'automatic',
        loader: { '.module.css': 'local-css', '.woff2': 'dataurl', '.ttf': 'dataurl' },
    });
    await writeFile(bundle, result.outputFiles.find(({ path }) => path.endsWith('.mjs')).contents);
    ({ Modal, OrderResultModal } = await import(bundle.href));
    modalCss = result.outputFiles.find(({ path }) => path.endsWith('.css')).text;
});

after(() => rm(bundle, { force: true }));

function documentFixture(t, path = '/') {
    const dom = new JSDOM('<div id="app"></div>', { url: `https://shop.example${path}` });
    const { window } = dom;
    const { document } = window;
    globalThis.window = window;
    globalThis.document = document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    // jsdom does not implement the native top layer or its focus behavior.
    window.HTMLDialogElement.prototype.showModal = function () {
        this.open = true;
        this.querySelector('button').focus();
    };
    window.HTMLDialogElement.prototype.close = function () {
        this.open = false;
        if (this.contains(document.activeElement)) document.activeElement.blur();
    };
    const container = document.getElementById('app');
    let root;
    t.after(async () => {
        await act(() => root?.unmount());
        dom.window.close();
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
        delete globalThis.document;
        delete globalThis.window;
    });
    return {
        window, container,
        async render(element, hydrate = false) {
            await act(async () => {
                if (hydrate) root = hydrateRoot(container, element);
                else {
                    root ??= createRoot(container);
                    root.render(element);
                }
            });
        },
    };
}

test('Modal follows its open prop, renders arbitrary content, and routes Escape and the close button through onClose', async (t) => {
    const { window, container, render } = documentFixture(t);
    let closeRequests = 0;
    const element = (open) => createElement(Fragment, null,
        createElement('button', { id: 'outside' }, 'Открыть'),
        createElement(Modal, { open, onClose: () => { closeRequests += 1; }, labelledBy: 'title' },
            createElement('h2', { id: 'title' }, 'Произвольное содержимое'),
            createElement('a', { href: '/details' }, 'Подробнее')));
    assert.doesNotMatch(renderToString(element(true)), /<dialog[^>]*\sopen[=> ]/);
    await render(element(false));
    const outside = container.querySelector('#outside');
    outside.focus();
    await render(element(true));
    const dialog = container.querySelector('dialog');
    const closeButton = dialog.querySelector('button');
    assert.equal(dialog.open, true);
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(dialog.getAttribute('aria-labelledby'), 'title');
    assert.equal(dialog.querySelector('a').textContent, 'Подробнее');
    assert.equal(window.document.activeElement, closeButton);
    assert.match(modalCss, /html:has\([^)]*\[open\]\)\s*\{\s*overflow: hidden/);
    assert.match(modalCss, /::backdrop\s*\{[^}]*backdrop-filter:\s*blur/);

    const escape = new window.Event('cancel', { cancelable: true });
    await act(() => dialog.dispatchEvent(escape));
    assert.equal(escape.defaultPrevented, true);
    assert.equal(dialog.open, true);
    await act(() => closeButton.click());
    assert.equal(closeRequests, 2);
    await render(element(false));
    assert.equal(dialog.open, false);
    assert.equal(window.document.activeElement, outside);
});

test('order result hydrates without a banner, polls pending orders and closes without changing other URL data', async (t) => {
    const { window, container, render } = documentFixture(t, `/offers/?utm=summer%20sale&oysite_order=${token}&tag=one&tag=two&oysite_order=extra#prices`);
    window.history.replaceState({ page: 'offers' }, '');
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(pending));
    const element = createElement(Fragment, null, createElement('main', null, 'Содержимое сайта'),
        createElement(OrderResultModal, { tokens: { '--site-color-bg': '#eeddcc' } }));
    container.innerHTML = renderToString(element);
    assert.equal(container.querySelector('dialog'), null);
    const originalContent = container.querySelector('main');
    await render(element, true);
    const dialog = container.querySelector('dialog');
    assert.ok(dialog.open);
    assert.match(dialog.textContent, /Ожидаем подтверждение оплаты/);
    assert.equal(dialog.previousElementSibling, null);
    assert.equal(dialog.parentElement.style.getPropertyValue('--site-color-bg'), '#eeddcc');
    assert.equal(container.querySelector('main'), originalContent);
    const [url, options] = fetch.mock.calls[0].arguments;
    assert.equal(url, `/api/payments/orders/${token}`);
    assert.equal(options.cache, 'no-store');
    await act(async () => { t.mock.timers.tick(3000); });
    assert.equal(fetch.mock.callCount(), 2);

    const close = [...dialog.querySelectorAll('button')].find((button) => button.textContent === 'Закрыть');
    await act(() => close.click());
    assert.equal(container.querySelector('dialog'), null);
    assert.equal(window.location.href, 'https://shop.example/offers/?utm=summer%20sale&tag=one&tag=two#prices');
    assert.deepEqual(window.history.state, { page: 'offers' });
    assert.ok(options.signal.aborted);
    await act(async () => { t.mock.timers.tick(3000); });
    assert.equal(fetch.mock.callCount(), 2);
});

for (const [result, title, description] of [
    [{ paymentStatus: 'paid', isTest: true }, 'Оплата подтверждена', 'Ваш заказ оплачен.'],
    [{ paymentStatus: 'paid', fulfillmentStatus: 'completed' }, 'Оплата подтверждена', 'Заказ оплачен и выполнен.'],
    [{ providerStatus: 'order_canceled' }, 'Оплата отменена', 'Заказ не оплачен.'],
    [{ providerStatus: 'order_denied' }, 'Платёж отклонён банком', 'Заказ не оплачен.'],
]) {
    test(`order result: ${title} (${description})`, async (t) => {
        const { container, render } = documentFixture(t, `/?oysite_order=${token}`);
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ ...pending, ...result }));
        await render(createElement(OrderResultModal));
        const dialog = container.querySelector('dialog');
        assert.equal(dialog.querySelector('h2').textContent, title);
        assert.ok(dialog.textContent.includes(description));
        assert.equal(dialog.querySelector('dd').textContent, orderNumber);
        assert.equal(dialog.textContent.includes('Тестовый заказ'), Boolean(result.isTest));
        await act(async () => { t.mock.timers.tick(3000); });
        assert.equal(fetch.mock.callCount(), 1);
    });
}

test('paid result shows the published My Orders action only when authorized; otherwise offers email or seller help', async (t) => {
    const { window, container, render } = documentFixture(t, `/offers?oysite_order=${token}&keep=1#detail`);
    const order = { ...pending, paymentStatus: 'paid', customerEmailExpected: true };
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(order));
    const element = createElement(OrderResultModal);
    await render(element);
    assert.equal(container.querySelector('dialog a'), null);
    assert.match(container.querySelector('dialog').textContent, /будут отправлены на вашу электронную почту/);
    const continueButton = [...container.querySelectorAll('dialog button')].find((item) => item.textContent === 'Продолжить');
    await act(() => continueButton.click());
    assert.equal(window.location.href, 'https://shop.example/offers?keep=1#detail');

    fetch.mock.mockImplementation(async () => Response.json({ ...order, canOpenMyOrders: true }));
    await act(() => {
        window.history.pushState(null, '', `/offers?oysite_order=${token}#detail`);
        window.dispatchEvent(new window.PopStateEvent('popstate'));
    });
    const link = container.querySelector('dialog a');
    assert.equal(link.getAttribute('href'), '/my-orders');
    assert.equal(link.textContent, 'Мои заказы');
    assert.doesNotMatch(container.querySelector('dialog').textContent, /будут отправлены/);
});

test('invalid tokens open an invalid-order dialog without a request; server errors still offer manual refresh', async (t) => {
    const { window, container, render } = documentFixture(t, '/shop?oysite_order=#receipt');
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 500 }));
    await render(createElement(OrderResultModal));
    assert.equal(container.querySelector('h2').textContent, 'Заказ не найден');
    assert.equal(fetch.mock.callCount(), 0);
    await act(() => container.querySelector('dialog button').click());
    assert.equal(window.location.href, 'https://shop.example/shop#receipt');

    window.history.pushState(null, '', `/shop?oysite_order=${token}#receipt`);
    await act(async () => { window.dispatchEvent(new window.PopStateEvent('popstate')); });
    const dialog = container.querySelector('dialog');
    assert.equal(dialog.querySelector('h2').textContent, 'Не удалось проверить оплату');
    fetch.mock.mockImplementation(async () => new Response(null, { status: 404 }));
    await act(async () => { [...dialog.querySelectorAll('button')].find((button) => button.textContent === 'Обновить статус').click(); });
    assert.equal(fetch.mock.callCount(), 2);
    assert.equal(dialog.querySelector('h2').textContent, 'Заказ не найден');
    assert.equal(dialog.querySelector('dd'), null);
});
