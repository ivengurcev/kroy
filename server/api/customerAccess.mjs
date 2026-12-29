import { createHash } from 'node:crypto';
import { bodyLimit } from 'hono/body-limit';
import { CUSTOMER_ACCESS_PATH, CUSTOMER_CALLBACK_PATH, isCustomerAccessOrigin } from '../authLink.mjs';
import getCurrentSite from './siteContext.mjs';
import getRequestOrigin from './requestOrigin.mjs';
import { noStore } from './authRequests.mjs';
import { MY_ORDERS_KEY, MY_ORDERS_PATH } from '../../shared/systemPages.mjs';
import { getPublishedDynamicPage } from './sitePublicationState.mjs';

const script = `async function openCustomerAccess() {
    const message = document.getElementById('customer-access-status');
    const token = new URLSearchParams(location.hash.slice(1)).get('token');
    if (!location.hash) return;
    history.replaceState(null, '', ${JSON.stringify(CUSTOMER_ACCESS_PATH)});
    if (!token) return;
    message.textContent = 'Проверяем ссылку…';
    try {
        const csrf = await fetch('/auth/csrf', { cache: 'no-store', redirect: 'error' });
        const { csrfToken } = await csrf.json();
        if (!csrf.ok || !csrfToken) throw new Error();
        const response = await fetch(${JSON.stringify(CUSTOMER_CALLBACK_PATH)}, {
            method: 'POST', cache: 'no-store', redirect: 'error',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Auth-Return-Redirect': '1' },
            body: new URLSearchParams({ token, csrfToken, callbackUrl: ${JSON.stringify(CUSTOMER_ACCESS_PATH)} }),
        });
        const { url } = await response.json();
        if (!response.ok || typeof url !== 'string') throw new Error();
        const result = new URL(url, location.origin);
        const code = result.searchParams.get('code');
        if (result.pathname === ${JSON.stringify(MY_ORDERS_PATH)}
            || result.pathname === ${JSON.stringify(CUSTOMER_ACCESS_PATH)} || code === 'customer_session_preserved') {
            if (result.pathname === ${JSON.stringify(MY_ORDERS_PATH)} || document.body.dataset.ordersPublished === 'true') {
                location.replace(${JSON.stringify(MY_ORDERS_PATH)});
                return;
            }
            message.textContent = 'Доступ покупателя открыт.';
        } else if (code === 'customer_session_conflict') {
            message.textContent = 'Уже открыт другой аккаунт. Откройте ссылку в отдельном браузере или после выхода из текущего аккаунта.';
        } else if (code === 'customer_rate_limited') {
            message.textContent = 'Слишком много попыток. Попробуйте позже.';
        } else {
            message.textContent = 'Ссылка недействительна или отозвана.';
        }
    } catch {
        message.textContent = 'Не удалось открыть ссылку. Попробуйте снова открыть её из письма.';
    }
}
openCustomerAccess();`;

const scriptHash = createHash('sha256').update(script).digest('base64');
const headers = {
    ...noStore,
    'Content-Security-Policy': `default-src 'none'; script-src 'sha256-${scriptHash}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
    'Referrer-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
};

export function configureCustomerAccess(app) {
    app.post(CUSTOMER_CALLBACK_PATH, async (c, next) => {
        await next();
        c.header('Cache-Control', 'no-store');
    }, bodyLimit({ maxSize: 2048 }));
}

export async function getCustomerAccessPage(c, publicationOptions) {
    if (!isCustomerAccessOrigin(getRequestOrigin(c))) return c.text('Ссылка недоступна на этом адресе.', 404, headers);
    const site = await getCurrentSite(c);
    if (!site) return c.text('Сайт не найден.', 404, headers);
    const published = await getPublishedDynamicPage(site, MY_ORDERS_KEY, publicationOptions);
    return c.html(`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Доступ покупателя</title></head>
<body data-orders-published="${published?.path === MY_ORDERS_PATH}"><main><h1>Доступ покупателя</h1>
<p id="customer-access-status" role="status">Откройте постоянную ссылку.</p>
<noscript><p>Для открытия ссылки включите JavaScript.</p></noscript>
<p><a href="/">На главную</a></p>
</main><script>${script}</script></body></html>`, 200, headers);
}
