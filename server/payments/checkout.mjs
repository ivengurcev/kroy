import { getActivePaymentIntegration } from '../../db/sitePaymentIntegrations.mjs';
import { createOrder } from '../../db/orders.mjs';
import { getPaymentProvider } from './providers.mjs';
import { createProdamusPaymentLink } from './prodamus.mjs';
import PaymentError from './paymentError.mjs';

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
