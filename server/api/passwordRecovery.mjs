import { isValidPassword } from '../../db/passwords.mjs';
import { issuePasswordReset, resetPassword } from '../../db/passwordRecovery.mjs';
import { normalizeEmail } from '../../db/users.mjs';
import isValidHostname from '../../build/nginx/isValidHostname.mjs';
import { sendEmail } from '../notifications/email.mjs';
import clientIp from './clientIp.mjs';
import getCurrentSite from './siteContext.mjs';

const windowMs = 10 * 60 * 1000;
const attempts = new Map();
let resetAt = 0;
const noStore = { 'Cache-Control': 'no-store' };

function retryAfter(key, limit) {
    const now = Date.now();
    if (resetAt <= now) {
        attempts.clear();
        resetAt = now + windowMs;
    }
    const count = attempts.get(key) ?? 0;
    if (count >= limit || (!count && attempts.size >= 10_000)) {
        return Math.ceil((resetAt - now) / 1000);
    }
    attempts.set(key, count + 1);
    return 0;
}

async function readBody(c) {
    if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('Content-Type') ?? '')) return null;
    const reader = c.req.raw.body?.getReader();
    if (!reader) return null;
    const decoder = new TextDecoder();
    let body = '';
    let size = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) return JSON.parse(body + decoder.decode());
            size += value.byteLength;
            if (size > 8192) {
                void reader.cancel().catch(() => {});
                return null;
            }
            body += decoder.decode(value, { stream: true });
        }
    } catch {
        return null;
    }
}

function resetLink(hostname) {
    const link = new URL(`https://${hostname}/auth/signin?recovery=reset`);
    if (process.env.NODE_ENV === 'development' && hostname.endsWith('.localhost')) {
        const endpoint = new URL(process.env.KROY_DEV_ORIGIN || 'http://localhost:8080');
        if (endpoint.protocol === 'http:') link.protocol = 'http:';
        link.port = endpoint.port;
    }
    return link;
}

async function sendResetLink(c, email) {
    try {
        const site = await getCurrentSite(c);
        if (!site || !isValidHostname(site.hostname) || retryAfter(`email:${site.id}:${email}`, 3)) return;
        const link = resetLink(site.hostname);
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
    } catch {
        console.error('[password recovery] Could not prepare or send reset email');
    }
}

export async function postPasswordResetRequest(c) {
    const wait = retryAfter(`request:${clientIp(c)}`, 10);
    if (wait) return c.json({ error: 'rate_limited' }, 429, { ...noStore, 'Retry-After': String(wait) });

    const { email } = await readBody(c) ?? {};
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

    const { token, password } = await readBody(c) ?? {};
    if (!isValidPassword(password) || password.length > 1024) {
        return c.json({ error: 'invalid_password' }, 400, noStore);
    }
    try {
        const site = await getCurrentSite(c);
        if (!site || !(await resetPassword(token, password, site.id))) {
            return c.json({ error: 'invalid_token' }, 400, noStore);
        }
        return c.json({ ok: true }, 200, noStore);
    } catch {
        console.error('[password recovery] Could not reset password');
        return c.json({ error: 'reset_failed' }, 500, noStore);
    }
}
