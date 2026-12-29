import { decryptSecret, deriveSecretKey, encryptSecret } from '../secretEncryption.mjs';

const PREFIX = 'encrypted:v1:';

function encryptionKey() {
    const secret = process.env.PAYMENT_ENCRYPTION_KEY || process.env.AUTH_SECRET;
    if (!secret || secret.length < 32) throw new Error('Payment encryption key is not configured');
    return deriveSecretKey(secret, 'payment-secrets-v1');
}

export function encryptPaymentSecret(value) {
    return PREFIX + encryptSecret(value, encryptionKey());
}

export function decryptPaymentSecret(value) {
    // Compatibility with existing integrations; re-saving settings encrypts legacy keys.
    if (!value?.startsWith(PREFIX)) return value;
    return decryptSecret(value.slice(PREFIX.length), encryptionKey());
}
