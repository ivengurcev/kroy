import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { pool } from './client.mjs';
import { decryptSecret, deriveSecretKey, encryptSecret } from '../server/secretEncryption.mjs';

const PREFIX = 'encrypted:v1:';
const activeLink = `u.status = 'active' AND sm.customer_link_hash IS NOT NULL
    AND sm.customer_link_email = lower(u.email)`;
const scopedLink = `JOIN users u ON u.id = sm.user_id
    JOIN domains d ON d.site_id = sm.site_id AND d.hostname = sm.customer_link_hostname`;

function hashToken(token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const bytes = Buffer.from(token, 'base64url');
    if (bytes.toString('base64url') !== token) return null;
    return createHash('sha256').update(bytes).digest('hex');
}

function encryptionKey() {
    const secret = process.env.CUSTOMER_LINK_ENCRYPTION_KEY;
    if (!secret || secret.length < 32) throw new Error('CUSTOMER_LINK_ENCRYPTION_KEY is not configured');
    return deriveSecretKey(secret, 'customer-order-links-v1');
}

function linkContext(siteId, userId, hostname, email, id) {
    return Buffer.from(JSON.stringify([siteId, userId, hostname, email, id]));
}

export async function generateCustomerLink(siteId, userId, hostname, { showLink = false } = {}) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const link = await prepareCustomerLink(client, siteId, userId, hostname, { showLink, allowReissue: true });
        await client.query('COMMIT');
        if (!link) return null;
        return showLink ? { hostname, token: link.token } : { hostname };
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally { client.release(); }
}

// The caller commits the link before using its token outside the database.
export async function prepareCustomerLink(client, siteId, userId, hostname, { showLink, allowReissue, recipient }) {
    const { rows: [member] } = await client.query(`SELECT lower(u.email) AS email, u.email AS recipient,
        sm.customer_link_id AS id, sm.customer_link_hostname AS hostname, sm.customer_link_email AS link_email,
        sm.customer_link_hash AS hash, sm.customer_link_encrypted AS encrypted, sm.customer_link_revoked_at AS revoked_at
        FROM site_memberships sm JOIN users u ON u.id = sm.user_id
        JOIN domains d ON d.site_id = sm.site_id AND d.hostname = $3
        WHERE sm.site_id = $1 AND sm.user_id = $2 AND u.status = 'active'
        FOR UPDATE OF sm FOR SHARE OF u, d`, [siteId, userId, hostname]);
    if (!member || (recipient && recipient !== member.recipient)
        || (member.revoked_at && !allowReissue)
        || (member.hostname && member.hostname !== hostname) || (member.hash && member.link_email !== member.email)) {
        return null;
    }

    let token;
    let linkId = member.id;
    if (!member.hash) {
        linkId = randomUUID();
        token = randomBytes(32).toString('base64url');
        const encrypted = PREFIX + encryptSecret(token, encryptionKey(), linkContext(siteId, userId, hostname, member.email, linkId));
        await client.query(`UPDATE site_memberships SET customer_link_id = $3, customer_link_hostname = $4,
            customer_link_email = $5, customer_link_hash = $6, customer_link_encrypted = $7, customer_link_revoked_at = NULL
            WHERE site_id = $1 AND user_id = $2`, [siteId, userId, linkId, hostname, member.email, hashToken(token), encrypted]);
    } else if (showLink) {
        if (!member.encrypted.startsWith(PREFIX)) throw new Error('Unsupported customer link encryption format');
        token = decryptSecret(member.encrypted.slice(PREFIX.length), encryptionKey(),
            linkContext(siteId, userId, hostname, member.email, linkId));
        if (hashToken(token) !== member.hash) throw new Error('Invalid stored customer link');
    }
    return showLink ? { hostname, token, linkId } : { hostname, linkId };
}

export async function inspectCustomerLink(siteId, userId) {
    const { rows: [link] } = await pool.query(`SELECT sm.customer_link_hostname AS hostname,
        sm.customer_link_revoked_at AS "revokedAt", CASE
            WHEN sm.customer_link_id IS NULL THEN 'not_issued'
            WHEN sm.customer_link_revoked_at IS NOT NULL THEN 'revoked'
            WHEN u.status <> 'active' OR sm.customer_link_email <> lower(u.email) OR d.hostname IS NULL THEN 'inactive'
            ELSE 'active'
        END AS status FROM site_memberships sm JOIN users u ON u.id = sm.user_id
        LEFT JOIN domains d ON d.site_id = sm.site_id AND d.hostname = sm.customer_link_hostname
        WHERE sm.site_id = $1 AND sm.user_id = $2`, [siteId, userId]);
    return link ?? null;
}

export async function revokeCustomerLink(siteId, userId) {
    const result = await pool.query(`UPDATE site_memberships
        SET customer_link_hash = NULL, customer_link_encrypted = NULL, customer_link_revoked_at = clock_timestamp()
        WHERE site_id = $1 AND user_id = $2 AND customer_link_hash IS NOT NULL`, [siteId, userId]);
    return result.rowCount === 1;
}

export async function authenticateCustomerLink(token, hostname, currentUser) {
    const hash = hashToken(token);
    if (!hash || !hostname) return null;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { rows: [member] } = await client.query(`SELECT u.id, u.email, u.session_version AS "sessionVersion",
            sm.site_id AS "siteId", sm.customer_link_id AS "linkId"
            FROM site_memberships sm ${scopedLink}
            WHERE sm.customer_link_hash = $1 AND d.hostname = $2 AND ${activeLink}
            FOR UPDATE OF sm FOR NO KEY UPDATE OF u FOR SHARE OF d`, [hash, hostname]);
        if (!member || (currentUser && currentUser.id !== member.id)) {
            await client.query('ROLLBACK');
            return member ? { conflict: true } : null;
        }
        await client.query(`WITH associated AS (
            UPDATE orders SET user_id = $2, candidate_user_id = NULL
            WHERE site_id = $1 AND candidate_user_id = $2 AND user_id IS NULL
                AND payment_status = 'paid' AND lower(checkout_email) = lower($3)
            RETURNING id, checkout_phone, paid_at
        )
        UPDATE users SET phone = (
            SELECT checkout_phone FROM associated WHERE checkout_phone IS NOT NULL ORDER BY paid_at DESC, id DESC LIMIT 1
        ) WHERE id = $2 AND phone IS NULL AND EXISTS (SELECT 1 FROM associated WHERE checkout_phone IS NOT NULL)`,
        [member.siteId, member.id, member.email]);
        await client.query('COMMIT');
        return { ...member, hostname };
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally { client.release(); }
}

export async function findCustomerSession(token, hostname) {
    if (!hostname || hostname !== token.hostname || !Number.isInteger(token.sessionVersion)
        || !Number.isSafeInteger(token.customerExpiresAt) || token.customerExpiresAt <= Date.now()
        || !token.id || !token.siteId || !token.linkId) return null;
    const { rows: [user] } = await pool.query(`SELECT u.id, u.email, u.phone
        FROM site_memberships sm ${scopedLink}
        WHERE u.id = $1 AND sm.site_id = $2 AND sm.customer_link_id = $3 AND d.hostname = $4
            AND u.session_version = $5 AND ${activeLink}`,
    [token.id, token.siteId, token.linkId, hostname, token.sessionVersion]);
    return user ?? null;
}
