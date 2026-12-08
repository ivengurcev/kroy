import { isValidPassword } from '../../db/passwords.mjs';
import { acceptSiteInvitation, inspectSiteInvitation } from '../../db/siteInvitations.mjs';
import { createAuthRateLimiter, noStore, readAuthBody } from './authRequests.mjs';
import clientIp from './clientIp.mjs';
import getCurrentSite from './siteContext.mjs';
import { apiLog } from '../apiDiagnostics.mjs';

const retryAfter = createAuthRateLimiter();
const errorStatus = { expired_token: 410, superseded_token: 410, consumed_token: 409, email_exists: 409 };

async function handleInvitation(c, accept) {
    const wait = retryAfter(`${accept ? 'accept' : 'inspect'}:${clientIp(c)}`, 20);
    if (wait) return c.json({ error: 'rate_limited' }, 429, { ...noStore, 'Retry-After': String(wait) });

    const { token, password } = await readAuthBody(c) ?? {};
    if (accept && (!isValidPassword(password) || password.length > 1024)) {
        return c.json({ error: 'invalid_password' }, 400, noStore);
    }

    try {
        const site = await getCurrentSite(c);
        const result = !site ? { error: 'invalid_token' }
            : accept ? await acceptSiteInvitation(token, password, site.id)
                : await inspectSiteInvitation(token, site.id);
        return c.json(result, result.error ? errorStatus[result.error] ?? 400 : 200, noStore);
    } catch (error) {
        apiLog.error({ err: error }, 'Could not process invitation');
        return c.json({ error: 'invitation_failed' }, 500, noStore);
    }
}

export const postSiteInvitationLookup = (c) => handleInvitation(c, false);
export const postSiteInvitationAccept = (c) => handleInvitation(c, true);
