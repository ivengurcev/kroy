import getCurrentSite from './siteContext.mjs';
import { apiLog } from '../apiDiagnostics.mjs';
import { isPlainObject } from '../../shared/pageFields.mjs';
import { getPaymentIntegrations, savePaymentIntegration, setPaymentIntegrationActive, deletePaymentSecretKey } from '../../db/sitePaymentIntegrations.mjs';
import { paymentProviders, getPaymentProvider, describePaymentProvider, PaymentSettingsError } from '../payments/providers.mjs';
import { pool } from '../../db/client.mjs';
import { MY_ORDERS_KEY, MY_ORDERS_PATH } from '../../shared/systemPages.mjs';
import { getPublishedDynamicPage } from './sitePublicationState.mjs';

async function sitePayments(site) {
    const integrations = await getPaymentIntegrations(site.id);
    const { rows: [page] } = await pool.query('SELECT id FROM pages WHERE site_id = $1 AND system_key = $2', [site.id, MY_ORDERS_KEY]);
    const published = page && await getPublishedDynamicPage(site, MY_ORDERS_KEY);
    const configured = integrations.some(({ isActive, settings }) => isActive || (settings.payformDomain && settings.secretKey));
    return { providers: Object.values(paymentProviders).map((provider) => describePaymentProvider(
        provider, integrations.find((integration) => integration.provider === provider.id),
    )), myOrders: { path: MY_ORDERS_PATH, pageId: page?.id ?? null,
        status: page ? (published?.id === page.id ? 'published' : 'draft') : configured ? 'conflict' : 'not_configured' } };
}

function paymentError(c, error) {
    if (error instanceof PaymentSettingsError) {
        const field = /ключ/i.test(error.message) ? 'secretKey' : /режим/i.test(error.message) ? 'testMode'
            : /PF2/.test(error.message) ? 'pf2' : 'payformDomain';
        return c.json({ error: error.message, fields: { [field]: error.message } }, 400);
    }
    apiLog.error({ err: error }, 'Failed to access site payment settings');
    return c.json({ error: 'Internal server error' }, 500);
}

export async function getSitePayments(c) {
    try {
        const site = await getCurrentSite(c);
        if (!site) return c.json({ error: 'Site not found' }, 404);
        return c.json(await sitePayments(site));
    } catch (error) {
        return paymentError(c, error);
    }
}

export async function patchSitePaymentSettings(c) {
    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body) || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'settings')) {
        return c.json({ error: 'Invalid payment settings' }, 400);
    }
    try {
        const provider = getPaymentProvider(c.req.param('provider'));
        const settings = provider.normalizeSettings(body.settings);
        const site = await getCurrentSite(c);
        if (!site) return c.json({ error: 'Site not found' }, 404);
        await savePaymentIntegration(site.id, provider.id, settings, provider.normalizeSettings);
        return c.json(await sitePayments(site));
    } catch (error) {
        return paymentError(c, error);
    }
}

export async function patchSitePaymentActivation(c) {
    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body) || Object.keys(body).length !== 1 || typeof body.isActive !== 'boolean') {
        return c.json({ error: 'Invalid activation settings' }, 400);
    }
    try {
        const provider = getPaymentProvider(c.req.param('provider'));
        const site = await getCurrentSite(c);
        if (!site) return c.json({ error: 'Site not found' }, 404);
        await setPaymentIntegrationActive(site.id, provider.id, body.isActive, provider.normalizeSettings);
        return c.json(await sitePayments(site));
    } catch (error) {
        return paymentError(c, error);
    }
}

export async function deleteSitePaymentSecretKey(c) {
    try {
        const provider = getPaymentProvider(c.req.param('provider'));
        const site = await getCurrentSite(c);
        if (!site) return c.json({ error: 'Site not found' }, 404);
        await deletePaymentSecretKey(site.id, provider.id);
        return c.json(await sitePayments(site));
    } catch (error) {
        return paymentError(c, error);
    }
}
