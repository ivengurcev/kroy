import { createHash, randomBytes } from 'node:crypto';
import { pool } from './client.mjs';
import { hashPassword } from './passwords.mjs';
import { normalizeEmail } from './users.mjs';

const tokenHash = (token) => createHash('sha256').update(token).digest('hex');
const validToken = `password_reset_token_hash = $1
    AND password_reset_expires_at > clock_timestamp() AND status = 'active'`;

export async function issuePasswordReset(email) {
    const token = randomBytes(32).toString('base64url');
    const { rowCount } = await pool.query(`UPDATE users
        SET password_reset_token_hash = $2, password_reset_expires_at = clock_timestamp() + interval '30 minutes'
        WHERE lower(email) = $1 AND status = 'active'`, [normalizeEmail(email), tokenHash(token)]);
    return rowCount ? token : null;
}

export async function resetPassword(token, password) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
    const hash = tokenHash(token);
    const { rowCount } = await pool.query(`SELECT 1 FROM users WHERE ${validToken}`, [hash]);
    if (!rowCount) return false;

    const passwordHash = await hashPassword(password);
    // Recheck while updating the row: a concurrent request can replace or consume the token.
    const result = await pool.query(`UPDATE users SET password_hash = $2,
        password_reset_token_hash = NULL, password_reset_expires_at = NULL
        WHERE ${validToken}`, [hash, passwordHash]);
    return result.rowCount === 1;
}
