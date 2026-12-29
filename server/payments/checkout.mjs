import { getActivePaymentIntegration } from '../../db/sitePaymentIntegrations.mjs';
import { createOrder } from '../../db/orders.mjs';
import { getPaymentProvider } from './providers.mjs';
import { createProdamusPaymentLink } from './prodamus.mjs';
import PaymentError from './paymentError.mjs';

export function normalizeCheckoutEmail(value) {
    if (typeof value !== 'string') return null;
    const email = value.trim();
    const [local, domain, extra] = email.split('@');
    if (email.length > 254 || local.length > 64 || !domain || extra !== undefined) return null;
    return /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i.test(local)
        && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(domain)
        ? email : null;
}

export function normalizeCheckoutPhone(value) {
    if (typeof value !== 'string' || value.length > 32 || !/^\+?[\d ()-]+$/.test(value.trim())) return null;
    const phone = value.trim().replace(/[ ()-]/g, '');
    return /^\+?\d{7,15}$/.test(phone) ? phone : null;
}

export function isPaymentConfigured(integration) {
    if (!integration?.isActive || integration.provider !== 'prodamus') return false;
    try {
        return Boolean(getPaymentProvider(integration.provider).normalizeSettings(integration.settings).secretKey);
    } catch { return false; }
}

export async function paymentAvailable(siteId) {
    return isPaymentConfigured(await getActivePaymentIntegration(siteId));
}

export async function startPayment(siteId, productId, origin, { requirePf2, userId, customerEmail, customerPhone } = {}) {
    const integration = await getActivePaymentIntegration(siteId);
    if (!isPaymentConfigured(integration)) throw new PaymentError('Оплата временно недоступна.', 503);
    const settings = getPaymentProvider(integration.provider).normalizeSettings(integration.settings);
    if (requirePf2 && !settings.pf2) throw new PaymentError('Для этого запуска требуется активный Prodamus.Pay (PF2).', 400);
    const order = await createOrder(siteId, productId, { ...integration, settings }, origin, { userId, customerEmail, customerPhone });
    return createProdamusPaymentLink(order.product, settings, process.env.PRODAMUS_SYS, {
        id: order.id, siteId, returnUrl: `${origin}/?oysite_order=${order.token}`,
    }, { customerEmail, customerPhone });
}
