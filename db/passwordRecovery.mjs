import { createHash, randomBytes } from 'node:crypto';
import { pool } from './client.mjs';
import { hashPassword } from './passwords.mjs';
import { normalizeEmail } from './users.mjs';

const tokenHash = (siteId, token) => createHash('sha256').update(`${siteId}:${token}`).digest('hex');
const eligibleAdmin = `u.status = 'active' AND NOT u.is_superadmin AND u.password_hash IS NOT NULL
    AND EXISTS (SELECT 1 FROM site_memberships sm
        WHERE sm.user_id = u.id AND sm.site_id = $2 AND sm.role = 'admin')`;
const validToken = `password_reset_token_hash = $1
    AND password_reset_expires_at > clock_timestamp() AND ${eligibleAdmin}`;
const invalidateCredentials = `session_version = session_version + 1,
    password_reset_token_hash = NULL, password_reset_expires_at = NULL`;

export async function issuePasswordReset(email, siteId) {
    const token = randomBytes(32).toString('base64url');
    const { rowCount } = await pool.query(`UPDATE users u
        SET password_reset_token_hash = $3, password_reset_expires_at = clock_timestamp() + interval '30 minutes'
        WHERE lower(email) = $1 AND ${eligibleAdmin}`, [normalizeEmail(email), siteId, tokenHash(siteId, token)]);
    return rowCount ? token : null;
}

export async function resetPassword(token, password, siteId) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
    const hash = tokenHash(siteId, token);
    const { rowCount } = await pool.query(`SELECT 1 FROM users u WHERE ${validToken}`, [hash, siteId]);
    if (!rowCount) return false;

    const passwordHash = await hashPassword(password);
    // Recheck while updating the row: a concurrent request can replace or consume the token.
    const result = await pool.query(`UPDATE users u SET password_hash = $3, ${invalidateCredentials}
        WHERE ${validToken}`, [hash, siteId, passwordHash]);
    return result.rowCount === 1;
}

export async function changeUserPassword(email, password) {
    const normalized = normalizeEmail(email);
    const passwordHash = await hashPassword(password);
    const { rowCount } = await pool.query(`UPDATE users SET password_hash = $2, ${invalidateCredentials}
        WHERE lower(email) = $1`, [normalized, passwordHash]);
    return rowCount === 1;
}
