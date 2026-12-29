import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { encode } from '@auth/core/jwt';
import { initAuthConfig } from '@hono/auth-js';
import { attachAPI } from '@vyaz/core/server/api.mjs';
import { attachRouter } from '@vyaz/core/server/router.mjs';
import { Hono } from 'hono';
import { pool } from '../db/client.mjs';
import { createUser } from '../db/users.mjs';
import auth, { hasAccess } from './auth.mjs';

test('administrative pages and APIs enforce full sessions and current permissions', async () => {
    assert.equal(process.env.PGDATABASE, 'kroy_auth_test', 'Run only against the isolated auth test database');
    const suffix = randomUUID();
    try {
        const [superadmin, siteAdmin, otherAdmin, blocked, customer] = await Promise.all([
            createUser({ email: `super-${suffix}@example.org`, password: 'test', is_superadmin: true }),
            createUser({ email: `admin-${suffix}@example.org`, password: 'test' }),
            createUser({ email: `other-${suffix}@example.org`, password: 'test' }),
            createUser({ email: `blocked-${suffix}@example.org`, password: 'test' }),
            createUser({ email: `customer-${suffix}@example.org`, password: 'test' }),
        ]);
        await pool.query("UPDATE users SET status = 'blocked' WHERE id = $1", [blocked.id]);
        const sites = (await pool.query(
            `INSERT INTO sites (slug, name) VALUES ($1, $2), ($3, $4) RETURNING id, slug`,
            [`auth-${suffix}-one`, 'One', `auth-${suffix}-two`, 'Two'],
        )).rows;
        const domains = [
            [`one-${suffix}.example`, sites[0].id],
            [`two-${suffix}.example`, sites[1].id],
        ];
        for (const [hostname, siteId] of domains) {
            await pool.query('INSERT INTO domains (site_id, hostname) VALUES ($1, $2)', [siteId, hostname]);
        }
        await pool.query(
            `INSERT INTO site_memberships (site_id, user_id, role)
             VALUES ($1, $2, 'admin'), ($3, $2, 'admin'), ($1, $4, 'admin'), ($1, $5, 'customer')`,
            [sites[0].id, siteAdmin.id, sites[1].id, otherAdmin.id, customer.id],
        );
        const request = (hostname) => ({ req: { header: (name) => name === 'Host' ? hostname : undefined } });
        const session = (user) => ({ session: { user: { id: user.id, email: user.email, accessLevel: 'full' } } });

        assert.equal(await hasAccess(session(superadmin), {}, request('unknown.example')), true);
        assert.equal(await hasAccess(session(siteAdmin), {}, request(domains[0][0])), true);
        assert.equal(await hasAccess(session(siteAdmin), {}, request(domains[1][0])), true);
        assert.equal(await hasAccess(session(otherAdmin), {}, request(domains[0][0])), true);
        assert.equal(await hasAccess(session(otherAdmin), {}, request(domains[1][0])), false);
        assert.equal(await hasAccess(session(blocked), {}, request(domains[0][0])), false);
        assert.equal(await hasAccess(session(siteAdmin), {}, request('missing.example')), false);
        assert.equal(await hasAccess(session({ id: otherAdmin.id, email: siteAdmin.email }), {}, request(domains[0][0])), false);
        assert.equal(await hasAccess(session(siteAdmin), {}), false);

        const config = auth({
            AUTH_URL: '/auth', CredentialsProvider: (options) => ({ ...options, type: 'credentials', id: 'credentials' }),
        });
        const { providers: [{ authorize }], callbacks: { jwt }, secret } = config;
        const app = new Hono();
        app.use('*', initAuthConfig(() => ({ ...config, trustHost: true })));
        await attachRouter(app, {
            auth, hasAccess, AUTH_SIGNIN: '/auth/signin',
            routes: [{ path: '/admin', isPrivate: true, disableSSR: true }],
        });
        app.get('/admin', (c) => c.text('admin'));
        await attachAPI(app, {
            API_ROOT: '/api', hasAccess,
            api: [['/site/orders', { private: true }, () => ({ ok: true })]],
        });
        const hostname = domains[0][0];
        const assertRoutes = async (token, status, host = hostname) => {
            const cookieName = '__Secure-authjs.session-token';
            const cookie = await encode({ token, secret, salt: cookieName });
            for (const path of ['/admin', '/api/site/orders']) {
                const response = await app.request(`https://${host}${path}`, {
                    headers: { Host: host, Cookie: `${cookieName}=${cookie}`, 'X-Forwarded-Host': hostname },
                });
                assert.equal(response.status, status, path);
            }
        };
        const signIn = async (user) => jwt({ token: {}, user: await authorize({ email: user.email, password: 'test' }) });
        const adminToken = await signIn(siteAdmin);
        assert.equal(adminToken.accessLevel, 'full');
        await assertRoutes(adminToken, 200);
        await assertRoutes(await signIn(otherAdmin), 403, domains[1][0]);
        await assertRoutes(await signIn(customer), 403);
        await assertRoutes({ ...adminToken, accessLevel: 'customer' }, 403);
        await assertRoutes({ ...await signIn(superadmin), accessLevel: 'customer' }, 403);

        const { rows: [passwordless] } = await pool.query(`INSERT INTO users (email, phone)
            VALUES ($1, '+15555550199') RETURNING id, email`, [`passwordless-${suffix}@example.org`]);
        assert.equal(await authorize({ email: passwordless.email, password: 'test', accessLevel: 'full' }), null);
        await assertRoutes({ ...passwordless, accessLevel: 'customer' }, 403);

        await pool.query("UPDATE site_memberships SET role = 'customer' WHERE site_id = $1 AND user_id = $2", [sites[0].id, siteAdmin.id]);
        await assertRoutes(adminToken, 403);
    } finally {
        await pool.end();
    }
});
