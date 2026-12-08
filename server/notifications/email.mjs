import nodemailer from 'nodemailer';
import { logger } from '../logger.mjs';

const log = logger.child({ module: 'email' });

const {
    SMTP_HOST = 'postbox.cloud.yandex.net',
    SMTP_PORT = '587',
    SMTP_KEY_ID,
    SMTP_KEY_SECRET,
    MAIL_FROM,
} = process.env;
const port = Number(SMTP_PORT || 587);
const credentials = [SMTP_KEY_ID, SMTP_KEY_SECRET, MAIL_FROM];
const validPort = Number.isInteger(port) && port >= 1 && port <= 65535;
const transport = credentials.every(Boolean) && validPort ? nodemailer.createTransport({
    host: SMTP_HOST || 'postbox.cloud.yandex.net',
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    auth: { user: SMTP_KEY_ID, pass: SMTP_KEY_SECRET },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
    disableFileAccess: true,
    disableUrlAccess: true,
}) : null;

export class EmailDeliveryError extends Error {}

export function isEmailConfigured() {
    if (!transport && (credentials.some(Boolean) || !validPort)) {
        log.error({ operation: 'configureEmail' }, 'Set SMTP_KEY_ID, SMTP_KEY_SECRET, MAIL_FROM and a valid SMTP_PORT');
    }
    return Boolean(transport);
}

export async function sendEmail({ to, subject, text, html, messageId }) {
    if (!transport) {
        throw new EmailDeliveryError('Set SMTP_KEY_ID, SMTP_KEY_SECRET, MAIL_FROM and a valid SMTP_PORT');
    }
    try {
        await transport.sendMail({ from: MAIL_FROM, to, subject, text, html, messageId });
    } catch (error) {
        // SMTP replies and transport errors can contain addresses or other message data.
        const code = ['EAUTH', 'ECONNECTION', 'EDNS', 'EENVELOPE', 'EMESSAGE', 'ESOCKET', 'ETIMEDOUT', 'ETLS']
            .find((code) => code === error?.code);
        const status = Number.isInteger(error?.responseCode) && error.responseCode >= 400 && error.responseCode <= 599
            ? error.responseCode : null;
        throw new EmailDeliveryError(['SMTP send failed', code, status].filter(Boolean).join(' '));
    }
}
