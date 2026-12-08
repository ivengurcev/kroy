import { isValidPassword } from '../../db/passwords.mjs';
import { issuePasswordReset, resetPassword } from '../../db/passwordRecovery.mjs';
import { normalizeEmail } from '../../db/users.mjs';
import isValidHostname from '../../build/nginx/isValidHostname.mjs';
import authLink from '../authLink.mjs';
import { sendEmail } from '../notifications/email.mjs';
import { createAuthRateLimiter, noStore, readAuthBody } from './authRequests.mjs';
import clientIp from './clientIp.mjs';
import getCurrentSite from './siteContext.mjs';
import { apiLog } from '../apiDiagnostics.mjs';

const retryAfter = createAuthRateLimiter();

async function sendResetLink(c, email) {
    try {
        const site = await getCurrentSite(c);
        if (!site || !isValidHostname(site.hostname) || retryAfter(`email:${site.id}:${email}`, 3)) return;
        const link = authLink(site.hostname, 'recovery=reset');
        const token = await issuePasswordReset(email, site.id);
        if (!token) return;

        // URL fragments never reach the web server or its access logs.
        link.hash = new URLSearchParams({ token }).toString();
        await sendEmail({
            to: email,
            subject: 'Сброс пароля Oysite',
            text: `Чтобы задать новый пароль, откройте ссылку:\n${link.href}\n\n`
                + 'Ссылка действует 30 минут и используется один раз. '
                + 'Если вы не запрашивали сброс пароля, проигнорируйте это письмо.',
        });
    } catch (error) {
        apiLog.error({ err: error, operation: 'sendResetLink' }, 'Could not prepare or send reset email');
    }
}

export async function postPasswordResetRequest(c) {
    const wait = retryAfter(`request:${clientIp(c)}`, 10);
    if (wait) return c.json({ error: 'rate_limited' }, 429, { ...noStore, 'Retry-After': String(wait) });

    const { email } = await readAuthBody(c) ?? {};
    if (typeof email !== 'string' || email.length > 254
        || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*$/i.test(email.trim())) {
        return c.json({ error: 'invalid_email' }, 400, noStore);
    }
    // Return the same response without waiting for account lookup or SMTP.
    void sendResetLink(c, normalizeEmail(email));
    return c.json({ ok: true }, 202, noStore);
}

export async function postPasswordReset(c) {
    const wait = retryAfter(`reset:${clientIp(c)}`, 20);
    if (wait) return c.json({ error: 'rate_limited' }, 429, { ...noStore, 'Retry-After': String(wait) });

    const { token, password } = await readAuthBody(c) ?? {};
    if (!isValidPassword(password) || password.length > 1024) {
        return c.json({ error: 'invalid_password' }, 400, noStore);
    }
    try {
        const site = await getCurrentSite(c);
        if (!site || !(await resetPassword(token, password, site.id))) {
            return c.json({ error: 'invalid_token' }, 400, noStore);
        }
        return c.json({ ok: true }, 200, noStore);
    } catch (error) {
        apiLog.error({ err: error }, 'Could not reset password');
        return c.json({ error: 'reset_failed' }, 500, noStore);
    }
}
