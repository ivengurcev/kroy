import getCurrentSite from './siteContext.mjs';
import { isPlainObject } from '../../shared/pageFields.mjs';
import isUuid from './isUuid.mjs';
import { paymentAvailable, startPayment } from '../payments/checkout.mjs';
import { normalizeCheckoutEmail, normalizeCheckoutPhone } from '../../shared/checkoutContacts.mjs';
import PaymentError from '../payments/paymentError.mjs';
import { apiLog } from '../apiDiagnostics.mjs';
import { getProductForPayment, isPayableProduct } from '../../db/catalog.mjs';
import { getSiteSessionUser } from '../auth.mjs';
import { readAuthBody } from './authRequests.mjs';
import { isLocalSiteHostname } from '../authLink.mjs';
import getRequestOrigin from './requestOrigin.mjs';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function getPaymentStatus(c) {
    try {
        const site = await getCurrentSite(c);
        if (!site) return c.json({ enabled: false }, 404, NO_STORE);
        return c.json({ enabled: await paymentAvailable(site.id) }, 200, NO_STORE);
    } catch (error) {
        apiLog.error({ err: error }, 'Failed to check payment availability');
        return c.json({ enabled: false }, 500, NO_STORE);
    }
}

export async function getCheckout(c) {
    const productId = c.req.query('productId');
    if (!isUuid(productId)) return c.json({ error: 'Некорректная позиция каталога.' }, 400, NO_STORE);
    try {
        const site = await getCurrentSite(c);
        const product = site && await getProductForPayment(site.id, productId);
        if (!isPayableProduct(product)) return c.json({ error: 'Позиция недоступна для оплаты.' }, 404, NO_STORE);
        const user = await getSiteSessionUser(c.get('authUser'), site);
        return c.json({
            name: product.name, price: product.price, currency: 'RUB',
            email: normalizeCheckoutEmail(user?.email) ?? '', phone: normalizeCheckoutPhone(user?.phone) ?? '',
        }, 200, NO_STORE);
    } catch {
        apiLog.error('Failed to load checkout');
        return c.json({ error: 'Не удалось открыть форму оплаты. Попробуйте позже.' }, 500, NO_STORE);
    }
}

export async function postPaymentStart(c) {
    const body = await readAuthBody(c);
    if (!isPlainObject(body) || !isUuid(body.productId)
        || Object.keys(body).some((key) => !['productId', 'email', 'phone'].includes(key))) {
        return c.json({ error: 'Некорректная позиция каталога.' }, 400, NO_STORE);
    }
    try {
        const site = await getCurrentSite(c);
        if (!site) return c.json({ error: 'Сайт не найден.' }, 404, NO_STORE);
        const user = await getSiteSessionUser(c.get('authUser'), site);
        const customerEmail = normalizeCheckoutEmail(body.email ?? user?.email);
        const customerPhone = normalizeCheckoutPhone(body.phone ?? user?.phone);
        if (!customerEmail || !customerPhone) {
            return c.json({ error: 'Укажите корректные email и телефон.' }, 400, NO_STORE);
        }
        const origin = process.env.NODE_ENV === 'development' && isLocalSiteHostname(site.hostname)
            ? getRequestOrigin(c) : new URL(c.req.url);
        if (!origin) return c.json({ error: 'Некорректный адрес оформления заказа.' }, 400, NO_STORE);
        if (process.env.NODE_ENV === 'production') origin.protocol = 'https:';
        return c.json({ url: await startPayment(site.id, body.productId, origin.origin, {
            userId: user?.id, customerEmail, customerPhone,
        }) }, 200, NO_STORE);
    } catch (error) {
        if (error instanceof PaymentError) return c.json({ error: error.message }, error.status, NO_STORE);
        // Do not log upstream errors: they can contain signed request data or merchant secrets.
        apiLog.error('Failed to start checkout');
        return c.json({ error: 'Не удалось начать оплату. Попробуйте позже.' }, 500, NO_STORE);
    }
}
