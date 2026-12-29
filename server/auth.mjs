import { findUserByEmail } from '../db/users.mjs';
import { verifyPassword } from '../db/passwords.mjs';
import { pool } from '../db/client.mjs';
import getHostname from './api/getHostname.mjs';
import { logger, setRequestLogContext } from './logger.mjs';

const log = logger.child({ module: 'auth' });
const FULL_ACCESS = 'full';
const CUSTOMER_ACCESS = 'customer';

async function authorize(credentials) {
    if (typeof credentials?.email !== 'string' || !credentials.email.trim()
        || typeof credentials?.password !== 'string' || !credentials.password) return null;

    const user = await findUserByEmail(credentials.email);
    if (!user || user.status !== 'active' || user.password_hash === null
        || !(await verifyPassword(credentials.password, user.password_hash))) return null;

    return {
        id: user.id, email: user.email, is_superadmin: user.is_superadmin,
        sessionVersion: user.session_version, accessLevel: FULL_ACCESS,
    };
}

async function findSessionUser(identity, version = 0) {
    if (!identity?.id || typeof identity.email !== 'string' || !Number.isInteger(version)) return null;
    const { rows: [user] } = await pool.query(
        `SELECT id, email, phone, is_superadmin
         FROM users
         WHERE id = $1 AND lower(email) = lower($2) AND status = 'active' AND session_version = $3
           AND ($4 OR password_hash IS NOT NULL)`,
        [identity.id, identity.email, version, identity.accessLevel === CUSTOMER_ACCESS],
    );
    return user ?? null;
}

export async function getFullSessionUser(authUser) {
    const identity = authUser?.session?.user ?? authUser?.user ?? authUser?.token ?? authUser;
    const token = authUser?.token ?? identity;
    if (identity?.accessLevel !== FULL_ACCESS || token.accessLevel !== FULL_ACCESS) return null;
    return findSessionUser(identity, token.sessionVersion);
}

export async function hasAccess(authUser, requirements, c) {
    const user = await getFullSessionUser(authUser);
    if (!user) return false;
    if (user.is_superadmin) return true;

    const hostname = c && getHostname(c);
    if (!hostname) return false;
    const { rowCount, rows } = await pool.query(
        `SELECT sm.site_id
         FROM site_memberships sm
         JOIN domains d ON d.site_id = sm.site_id
         WHERE sm.user_id = $1 AND sm.role = 'admin' AND d.hostname = $2`,
        [user.id, hostname],
    );
    if (rows?.[0]) setRequestLogContext({ siteId: rows[0].site_id });
    return rowCount > 0;
}

export default function auth({ AUTH_URL, CredentialsProvider }) {
    const secret = process.env.AUTH_SECRET;
    if (!secret) throw new Error('Задайте AUTH_SECRET в .env');

    return {
        secret,
        basePath: AUTH_URL,
        session: { strategy: 'jwt' },
        providers: [CredentialsProvider({
            credentials: {
                email: { label: 'Email', type: 'email' },
                password: { label: 'Пароль', type: 'password' },
            },
            authorize,
        })],
        callbacks: {
            async jwt({ token, user }) {
                if (user) {
                    token.id = user.id;
                    token.email = user.email;
                    token.is_superadmin = user.is_superadmin;
                    token.sessionVersion = user.sessionVersion;
                    token.accessLevel = user.accessLevel;
                    return token;
                }
                // Before access levels, this Auth.js instance issued only password sessions.
                if (token.accessLevel === undefined) token.accessLevel = FULL_ACCESS;
                if (token.accessLevel !== FULL_ACCESS && token.accessLevel !== CUSTOMER_ACCESS) return null;
                return await findSessionUser(token, token.sessionVersion) ? token : null;
            },
            session({ session, token }) {
                session.user = {
                    id: token.id,
                    email: token.email,
                    is_superadmin: token.is_superadmin === true,
                    sessionVersion: token.sessionVersion ?? 0,
                    accessLevel: token.accessLevel,
                };
                return session;
            },
        },
        logger: {
            error(error) { log.error({ err: error, authErrorType: error.type, operation: 'authJs' }, 'Ошибка авторизации Auth.js'); },
            warn(code) { log.warn({ code, operation: 'authJs' }, 'Предупреждение конфигурации Auth.js'); },
            debug() {},
        },
    };
}
