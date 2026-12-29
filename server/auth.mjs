import { findUserByEmail } from '../db/users.mjs';
import { verifyPassword } from '../db/passwords.mjs';
import { pool } from '../db/client.mjs';
import getHostname from './api/getHostname.mjs';
import { logger, setRequestLogContext } from './logger.mjs';
import { CredentialsSignin } from '@auth/core/errors';
import { verifyAuthRedirect } from '@vyaz/core/server/auth.mjs';
import { authenticateCustomerLink, findCustomerSession } from '../db/customerLinks.mjs';
import { CUSTOMER_ACCESS_PATH, CUSTOMER_CALLBACK_PATH, isCustomerAccessOrigin } from './authLink.mjs';
import { createAuthRateLimiter } from './api/authRequests.mjs';
import clientIp from './api/clientIp.mjs';
import getCurrentSite from './api/siteContext.mjs';
import getRequestOrigin from './api/requestOrigin.mjs';
import { MY_ORDERS_KEY, MY_ORDERS_PATH } from '../shared/systemPages.mjs';
import { getPublishedDynamicPage } from './api/sitePublicationState.mjs';

const log = logger.child({ module: 'auth' });
const FULL_ACCESS = 'full';
const CUSTOMER_ACCESS = 'customer';
const CUSTOMER_SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const limitCustomerLink = createAuthRateLimiter();
const readExistingSession = verifyAuthRedirect(false, { auth });

class CustomerLinkResult extends CredentialsSignin {
    constructor(code) {
        super();
        this.code = code;
    }
}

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
           AND password_hash IS NOT NULL`,
        [identity.id, identity.email, version],
    );
    return user ?? null;
}

export async function getFullSessionUser(authUser) {
    const identity = authUser?.session?.user ?? authUser?.user ?? authUser?.token ?? authUser;
    const token = authUser?.token ?? identity;
    if (identity?.accessLevel !== FULL_ACCESS || token.accessLevel !== FULL_ACCESS) return null;
    return findSessionUser(identity, token.sessionVersion);
}

export async function getSiteSessionUser(authUser, site) {
    const token = authUser?.token;
    if (token?.accessLevel === CUSTOMER_ACCESS) {
        return token.siteId === site.id ? findCustomerSession(token, site.hostname) : null;
    }
    return getFullSessionUser(authUser);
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

async function authorizeCustomer(credentials, c) {
    const origin = c && getRequestOrigin(c);
    if (!isCustomerAccessOrigin(origin) || c.req.path !== CUSTOMER_CALLBACK_PATH
        || c.req.header('Origin') !== origin.origin
        || credentials?.callbackUrl !== CUSTOMER_ACCESS_PATH) return null;
    const { hostname } = origin;
    if (limitCustomerLink(`${hostname}:${clientIp(c)}`, 60)) throw new CustomerLinkResult('customer_rate_limited');

    let result;
    let currentUser;
    try {
        await readExistingSession(c, async () => {});
        currentUser = c.get('authUser')?.session?.user;
        result = await authenticateCustomerLink(credentials.token, hostname, currentUser);
    } catch {
        log.error('Could not authenticate customer link');
        return null;
    }
    if (!result) return null;
    if (result.conflict) throw new CustomerLinkResult('customer_session_conflict');
    // Completing association must not replace or mint an administrative session.
    if (currentUser?.accessLevel === FULL_ACCESS) throw new CustomerLinkResult('customer_session_preserved');
    return { ...result, accessLevel: CUSTOMER_ACCESS, customerExpiresAt: Date.now() + CUSTOMER_SESSION_MS };
}

export default function auth({ c, AUTH_URL, CredentialsProvider }) {
    const secret = process.env.AUTH_SECRET;
    if (!secret) throw new Error('Задайте AUTH_SECRET в .env');

    return {
        secret,
        basePath: AUTH_URL,
        ...(process.env.NODE_ENV === 'production' && { useSecureCookies: true }),
        session: { strategy: 'jwt' },
        providers: [
            CredentialsProvider({
                credentials: {
                    email: { label: 'Email', type: 'email' },
                    password: { label: 'Пароль', type: 'password' },
                },
                authorize,
            }),
            CredentialsProvider({
                id: CUSTOMER_ACCESS,
                name: 'Постоянная ссылка',
                credentials: { token: { label: 'Токен', type: 'password' } },
                authorize: (credentials) => authorizeCustomer(credentials, c),
            }),
        ],
        callbacks: {
            ...(c?.req.path === CUSTOMER_CALLBACK_PATH && {
                async redirect({ baseUrl }) {
                    const origin = getRequestOrigin(c);
                    if (!isCustomerAccessOrigin(origin)) return new URL(CUSTOMER_ACCESS_PATH, baseUrl).href;
                    try {
                        const site = await getCurrentSite(c);
                        const published = site && await getPublishedDynamicPage(site, MY_ORDERS_KEY);
                        if (published?.path === MY_ORDERS_PATH) return new URL(MY_ORDERS_PATH, origin).href;
                    } catch {
                        log.error('Could not resolve published customer orders page');
                    }
                    return new URL(CUSTOMER_ACCESS_PATH, origin).href;
                },
            }),
            async jwt({ token, user }) {
                if (user) {
                    token.id = user.id;
                    token.email = user.email;
                    token.is_superadmin = user.is_superadmin;
                    token.sessionVersion = user.sessionVersion;
                    token.accessLevel = user.accessLevel;
                    if (user.accessLevel === CUSTOMER_ACCESS) {
                        token.siteId = user.siteId;
                        token.hostname = user.hostname;
                        token.linkId = user.linkId;
                        token.customerExpiresAt = user.customerExpiresAt;
                    }
                    return token;
                }
                // Before access levels, this Auth.js instance issued only password sessions.
                if (token.accessLevel === undefined) token.accessLevel = FULL_ACCESS;
                if (token.accessLevel === CUSTOMER_ACCESS) {
                    const origin = c && getRequestOrigin(c);
                    return isCustomerAccessOrigin(origin) && await findCustomerSession(token, origin.hostname) ? token : null;
                }
                if (token.accessLevel !== FULL_ACCESS) return null;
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
                if (token.accessLevel === CUSTOMER_ACCESS) {
                    session.expires = new Date(token.customerExpiresAt).toISOString();
                    session.user.siteId = token.siteId;
                    session.user.hostname = token.hostname;
                }
                return session;
            },
        },
        logger: {
            error(error) {
                if (error instanceof CustomerLinkResult) return;
                const details = c?.req.path.startsWith(CUSTOMER_CALLBACK_PATH) ? {} : { err: error };
                log.error({ ...details, authErrorType: error.type, operation: 'authJs' }, 'Ошибка авторизации Auth.js');
            },
            warn(code) { log.warn({ code, operation: 'authJs' }, 'Предупреждение конфигурации Auth.js'); },
            debug() {},
        },
    };
}
