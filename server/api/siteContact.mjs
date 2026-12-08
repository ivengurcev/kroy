import { getSiteContacts, normalizeSiteContacts, setSiteContacts } from '../../db/siteContacts.mjs';
import { apiLog } from '../apiDiagnostics.mjs';
import getCurrentSite from './siteContext.mjs';
import { normalizeSocialLink } from '../../shared/socialLinks.mjs';
import { isValidContactEmail } from '../../shared/contactLinks.mjs';

export async function getSiteContactSettings(c) {
    const site = await getCurrentSite(c);
    if (!site) return c.json({ error: 'Site not found' }, 404);
    return c.json(await getSiteContacts(site.id));
}

export async function patchSiteContactSettings(c) {
    let body;
    try {
        body = await c.req.json();
    } catch {
        return c.json({ error: 'Invalid contact settings' }, 400);
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return c.json({ error: 'Invalid contact settings' }, 400);
    }
    if (body.email !== undefined && (typeof body.email !== 'string'
        || (body.email.trim() && !isValidContactEmail(body.email.trim())))) {
        return c.json({ error: 'Проверьте email', fields: { email: 'Введите корректный email' } }, 400);
    }

    const site = await getCurrentSite(c);
    if (!site) return c.json({ error: 'Site not found' }, 404);

    try {
        const contacts = normalizeSiteContacts(body, { strictSocials: true });
        return c.json(await setSiteContacts(site.id, contacts));
    } catch (error) {
        if (/корректную HTTPS-ссылку/.test(error.message)) {
            const fields = {};
            for (const [index, social] of (body.socials || []).entries()) {
                try { normalizeSocialLink(social, { strict: true }); }
                catch { fields[`socials.${index}`] = 'Введите корректную HTTPS-ссылку или никнейм'; }
            }
            return c.json({ error: 'Проверьте ссылки социальных сетей', fields }, 400);
        }
        apiLog.error({ err: error }, 'Failed to save site contact settings');
        return c.json({ error: 'Internal server error' }, 500);
    }
}
