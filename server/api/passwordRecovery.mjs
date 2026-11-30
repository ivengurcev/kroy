import { isValidPassword } from '../../db/passwords.mjs';
import { issuePasswordReset, resetPassword } from '../../db/passwordRecovery.mjs';
import { normalizeEmail } from '../../db/users.mjs';
import { sendEmail } from '../notifications/email.mjs';
import clientIp from './clientIp.mjs';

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

function resetLink() {
    const configured = process.env.PASSWORD_RESET_ORIGIN;
    if (!configured) return null;
    const origin = new URL(configured);
    const localHttp = origin.protocol === 'http:' && process.env.NODE_ENV !== 'production'
        && (origin.hostname === 'localhost' || origin.hostname.endsWith('.localhost')
            || origin.hostname === '127.0.0.1' || origin.hostname === '[::1]');
    if ((!localHttp && origin.protocol !== 'https:') || origin.username || origin.password
        || origin.pathname !== '/' || origin.search || origin.hash) {
        throw new Error('Invalid password reset origin');
    }
    return new URL('/auth/signin?recovery=reset', origin);
}

async function sendResetLink(email) {
    try {
        const link = resetLink();
        if (!link) return;
        const token = await issuePasswordReset(email);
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
    const normalized = normalizeEmail(email);
    // Return the same response without waiting for account lookup or SMTP.
    if (!retryAfter(`email:${normalized}`, 3)) void sendResetLink(normalized);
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
        if (!(await resetPassword(token, password))) {
            return c.json({ error: 'invalid_token' }, 400, noStore);
        }
        return c.json({ ok: true }, 200, noStore);
    } catch {
        console.error('[password recovery] Could not reset password');
        return c.json({ error: 'reset_failed' }, 500, noStore);
    }
}
