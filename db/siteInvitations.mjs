import { createHash, randomBytes } from 'node:crypto';
import { pool } from './client.mjs';
import { hashPassword } from './passwords.mjs';
import { findUserByEmail, normalizeEmail } from './users.mjs';

const hashToken = (token, siteId) => createHash('sha256').update(`${siteId}:${token}`).digest('hex');
const validToken = (token) => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);

export async function issueSiteInvitation(email, siteId) {
    const normalizedEmail = normalizeEmail(email);
    const token = randomBytes(32).toString('base64url');
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // Serialize issuers even when there is no previous invitation to lock.
        await client.query('SELECT id FROM sites WHERE id = $1 FOR NO KEY UPDATE', [siteId]);
        await client.query(`UPDATE site_invitations SET superseded_at = clock_timestamp()
            WHERE site_id = $1 AND email = $2 AND accepted_at IS NULL AND superseded_at IS NULL`, [siteId, normalizedEmail]);
        // Check after locking the previous invitation: redemption may have just created the user.
        const user = await findUserByEmail(normalizedEmail, client);
        if (user && (user.password_hash !== null || user.status !== 'active' || user.is_superadmin)) {
            await client.query('ROLLBACK');
            return null;
        }
        await client.query(`INSERT INTO site_invitations (site_id, email, token_hash, expires_at)
            VALUES ($1, $2, $3, clock_timestamp() + interval '168 hours')`, [siteId, normalizedEmail, hashToken(token, siteId)]);
        await client.query('COMMIT');
        return token;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

async function lookupInvitation(client, hash, siteId, lock = false) {
    const { rows: [invitation] } = await client.query(`SELECT email, CASE
            WHEN accepted_at IS NOT NULL THEN 'consumed_token'
            WHEN superseded_at IS NOT NULL THEN 'superseded_token'
            WHEN expires_at <= clock_timestamp() THEN 'expired_token'
        END AS error
        FROM site_invitations WHERE token_hash = $1 AND site_id = $2 ${lock ? 'FOR UPDATE' : ''}`, [hash, siteId]);
    if (!invitation) return { error: 'invalid_token' };
    return invitation.error ? { error: invitation.error } : { email: invitation.email };
}

export async function inspectSiteInvitation(token, siteId) {
    if (!validToken(token)) return { error: 'invalid_token' };
    return lookupInvitation(pool, hashToken(token, siteId), siteId);
}

export async function acceptSiteInvitation(token, password, siteId) {
    const initial = await inspectSiteInvitation(token, siteId);
    if (initial.error) return initial;

    const passwordHash = await hashPassword(password);
    const hash = hashToken(token, siteId);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const invitation = await lookupInvitation(client, hash, siteId, true);
        if (invitation.error) {
            await client.query('ROLLBACK');
            return invitation;
        }
        const { rows: [user] } = await client.query(`INSERT INTO users (email, password_hash)
            VALUES ($1, $2)
            ON CONFLICT (lower(email)) DO UPDATE SET
                password_hash = EXCLUDED.password_hash,
                session_version = users.session_version + 1,
                password_reset_token_hash = NULL,
                password_reset_expires_at = NULL
            WHERE users.password_hash IS NULL AND users.status = 'active' AND NOT users.is_superadmin
            RETURNING id`, [invitation.email, passwordHash]);
        if (!user) {
            await client.query('ROLLBACK');
            return { error: 'email_exists' };
        }
        await client.query(`INSERT INTO site_memberships (site_id, user_id, role)
            VALUES ($1, $2, 'admin')
            ON CONFLICT (site_id, user_id) DO UPDATE SET role = EXCLUDED.role`, [siteId, user.id]);
        const { rowCount } = await client.query(`UPDATE site_invitations SET accepted_at = clock_timestamp()
            WHERE token_hash = $1 AND site_id = $2 AND expires_at > clock_timestamp()`, [hash, siteId]);
        if (!rowCount) {
            await client.query('ROLLBACK');
            return { error: 'expired_token' };
        }
        await client.query('COMMIT');
        return { ok: true };
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}
