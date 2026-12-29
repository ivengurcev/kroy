import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import { Auth } from '@auth/core';
import { encode } from '@auth/core/jwt';
import nodemailer from 'nodemailer';
import { pool } from './client.mjs';
import { changeUserPassword, issuePasswordReset, resetPassword } from './passwordRecovery.mjs';
import { createUser } from './users.mjs';
import auth, { hasAccess } from '../server/auth.mjs';

after(() => pool.end());

test('password recovery and CLI password changes revoke old sessions and restore protected access after sign-in', { timeout: 10_000 }, async (t) => {
    if (process.env.RUN_PASSWORD_RECOVERY_INTEGRATION_TESTS !== '1') {
        return t.skip('Requires an explicitly isolated password recovery database');
    }
    assert.match(process.env.PASSWORD_RECOVERY_TEST_DATABASE || '', /test/);
    assert.equal((await pool.query('SELECT current_database()')).rows[0].current_database,
        process.env.PASSWORD_RECOVERY_TEST_DATABASE);
    const originalPassword = 'original test password';
    const newPassword = 'new test password';
    const suffix = randomUUID();
    const hostname = `${suffix}.example.test`;
    const { rows: [site, otherSite] } = await pool.query(`INSERT INTO sites (slug, name)
        VALUES ($1, 'Recovery site'), ($2, 'Other site') RETURNING id`, [suffix, `other-${suffix}`]);
    const userIds = [];
    t.after(async () => {
        await pool.query('DELETE FROM site_memberships WHERE user_id = ANY($1::uuid[])', [userIds]);
        await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
        await pool.query('DELETE FROM domains WHERE site_id = $1', [site.id]);
        await pool.query('DELETE FROM sites WHERE id = ANY($1::uuid[])', [[site.id, otherSite.id]]);
    });
    const createTestUser = async (name, is_superadmin = false) => {
        const user = await createUser({ email: `${name}-${suffix}@example.test`, password: originalPassword, is_superadmin });
        userIds.push(user.id);
        return user;
    };
    const { id, email } = await createTestUser('admin');
    const root = await createTestUser('root', true);
    const blocked = await createTestUser('blocked');
    const customer = await createTestUser('customer');
    const { rows: [passwordless] } = await pool.query('INSERT INTO users (email) VALUES ($1) RETURNING id, email',
        [`passwordless-${suffix}@example.test`]);
    userIds.push(passwordless.id);
    const request = { req: { header: (name) => name === 'Host' ? hostname : undefined } };
    const pageRoute = { path: '/admin', isPrivate: true };
    const apiRequirements = { method: 'GET', private: true };
    const assertProtectedAccess = async (session, token, allowed) => {
        assert.equal(await hasAccess(session.user, pageRoute, request), allowed, 'protected page access');
        assert.equal(await hasAccess({ session, token }, apiRequirements, request), allowed, 'protected API access');
    };
    await pool.query('INSERT INTO domains (site_id, hostname) VALUES ($1, $2)', [site.id, hostname]);
    await pool.query(`INSERT INTO site_memberships (site_id, user_id, role)
        SELECT $1, id, 'admin' FROM users WHERE id = ANY($2::uuid[])`, [site.id, userIds]);
    await pool.query("UPDATE users SET status = 'blocked' WHERE id = $1", [blocked.id]);
    await pool.query("UPDATE site_memberships SET role = 'customer' WHERE site_id = $1 AND user_id = $2", [site.id, customer.id]);

    const config = auth({ AUTH_URL: '/auth', CredentialsProvider: (options) => ({ ...options, type: 'credentials', id: 'credentials' }) });
    const { providers: [{ authorize }], callbacks: { jwt }, secret } = config;
    const cookieName = '__Secure-authjs.session-token';
    const readSession = async (token) => {
        const cookie = await encode({ token, secret, salt: cookieName });
        return Auth(new Request('https://example.test/auth/session', { headers: { cookie: `${cookieName}=${cookie}` } }),
            { ...config, trustHost: true });
    };
    const legacy = { id, email, is_superadmin: false };
    const expectedSession = (sessionVersion) => ({ ...legacy, sessionVersion, accessLevel: 'full' });
    const beforeReset = await jwt({ token: {}, user: await authorize({ email, password: originalPassword }) });
    assert.equal(beforeReset.sessionVersion, 0);
    const legacySession = await (await readSession(legacy)).json();
    assert.deepEqual(legacySession.user, expectedSession(0));
    await assertProtectedAccess(legacySession, await jwt({ token: { ...legacy } }), true);

    assert.equal(await issuePasswordReset(`missing-${email}`, site.id), null);
    assert.equal(await issuePasswordReset(email, otherSite.id), null);
    assert.equal(await issuePasswordReset(root.email, site.id), null);
    assert.equal(await issuePasswordReset(blocked.email, site.id), null);
    assert.equal(await issuePasswordReset(customer.email, site.id), null);
    assert.equal(await issuePasswordReset(passwordless.email, site.id), null);

    const sent = Promise.withResolvers();
    for (const name of ['SMTP_KEY_ID', 'SMTP_KEY_SECRET', 'MAIL_FROM']) {
        const previous = process.env[name];
        process.env[name] = 'test@example.test';
        t.after(() => {
            if (previous === undefined) delete process.env[name];
            else process.env[name] = previous;
        });
    }
    t.mock.method(nodemailer, 'createTransport', () => ({ sendMail: sent.resolve }));
    const { postPasswordResetRequest, postPasswordReset } = await import('../server/api/passwordRecovery.mjs');
    const recoveryContext = (host, body) => {
        const raw = new Request('http://untrusted.example/api/password-reset', {
            method: 'POST', body: JSON.stringify(body),
            headers: { 'Content-Type': 'application/json', Host: host, 'X-Forwarded-Host': 'untrusted.example' },
        });
        return {
            req: { raw, header: (name) => raw.headers.get(name) },
            json: (data, status, headers) => Response.json(data, { status, headers }),
        };
    };
    const response = await postPasswordResetRequest(recoveryContext(`${hostname.toUpperCase()}:8443`, { email }));
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { ok: true });
    const { to, text } = await sent.promise;
    assert.equal(to, email);
    const link = new URL(text.split('\n')[1]);
    assert.equal(link.origin, `https://${hostname}`);
    assert.equal(link.pathname + link.search, '/auth/signin?recovery=reset');
    const superseded = new URLSearchParams(link.hash.slice(1)).get('token');

    const expired = await issuePasswordReset(email.toUpperCase(), site.id);
    const { rows: [record] } = await pool.query(`SELECT password_reset_token_hash AS hash, password_hash,
        extract(epoch FROM password_reset_expires_at - clock_timestamp())::float8 AS remaining
        FROM users WHERE id = $1`, [id]);
    assert.equal(record.hash, createHash('sha256').update(`${site.id}:${expired}`).digest('hex'));
    assert.ok(record.remaining > 1790 && record.remaining <= 1800);
    assert.equal(await resetPassword(superseded, newPassword, site.id), false);
    await pool.query(`UPDATE users SET password_reset_expires_at = clock_timestamp() - interval '1 second'
        WHERE id = $1`, [id]);
    assert.equal(await resetPassword(expired, newPassword, site.id), false);
    assert.equal(await resetPassword(randomBytes(32).toString('base64url'), newPassword, site.id), false);
    assert.equal(await resetPassword('malformed', newPassword, site.id), false);

    const beforeResetSession = await (await readSession(beforeReset)).json();
    assert.deepEqual(beforeResetSession.user, expectedSession(0));
    await assertProtectedAccess(beforeResetSession, beforeReset, true);
    const valid = await issuePasswordReset(email, site.id);
    await pool.query("INSERT INTO site_memberships (site_id, user_id, role) VALUES ($1, $2, 'admin')", [otherSite.id, id]);
    assert.equal(await resetPassword(valid, newPassword, otherSite.id), false);
    await pool.query("UPDATE site_memberships SET role = 'customer' WHERE site_id = $1 AND user_id = $2", [site.id, id]);
    assert.equal(await resetPassword(valid, newPassword, site.id), false);
    await pool.query("UPDATE site_memberships SET role = 'admin' WHERE site_id = $1 AND user_id = $2", [site.id, id]);
    await pool.query('UPDATE users SET password_hash = NULL WHERE id = $1', [id]);
    assert.equal(await resetPassword(valid, newPassword, site.id), false);
    await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [id, record.password_hash]);
    const consume = () => postPasswordReset(recoveryContext(hostname, { token: valid, password: newPassword }));
    assert.deepEqual((await Promise.all([consume(), consume()])).map((result) => result.status).sort(), [200, 400]);
    assert.equal(await resetPassword(valid, originalPassword, site.id), false);
    for (const [token, oldSession] of [[legacy, legacySession], [beforeReset, beforeResetSession]]) {
        const sessionResponse = await readSession(token);
        assert.equal(await sessionResponse.json(), null);
        assert.match(sessionResponse.headers.get('set-cookie'), /Max-Age=0/i);
        await assertProtectedAccess(oldSession, token, false);
    }
    assert.equal(await authorize({ email, password: originalPassword }), null);
    const afterReset = await jwt({ token: {}, user: await authorize({ email, password: newPassword }) });
    assert.equal(afterReset.sessionVersion, 1);
    const session = await (await readSession(afterReset)).json();
    assert.deepEqual(session.user, expectedSession(1));
    await assertProtectedAccess(session, afterReset, true);
    assert.deepEqual((await pool.query(`SELECT password_reset_token_hash, password_reset_expires_at
        FROM users WHERE id = $1`, [id])).rows[0], {
        password_reset_token_hash: null,
        password_reset_expires_at: null,
    });

    const cliPassword = 'password changed by CLI';
    const pending = await issuePasswordReset(email, site.id);
    assert.equal(await changeUserPassword(email.toUpperCase(), cliPassword), true);
    assert.equal(await resetPassword(pending, originalPassword, site.id), false);
    assert.equal(await (await readSession(afterReset)).json(), null);
    await assertProtectedAccess(session, afterReset, false);
    assert.equal(await authorize({ email, password: newPassword }), null);
    const afterCliChange = await jwt({ token: {}, user: await authorize({ email, password: cliPassword }) });
    const cliSession = await (await readSession(afterCliChange)).json();
    assert.deepEqual(cliSession.user, expectedSession(2));
    await assertProtectedAccess(cliSession, afterCliChange, true);
    const rootToken = await jwt({ token: {}, user: await authorize({ email: root.email, password: originalPassword }) });
    assert.equal(await changeUserPassword(root.email, cliPassword), true);
    assert.equal(await (await readSession(rootToken)).json(), null);
    assert.ok(await authorize({ email: root.email, password: cliPassword }));
    assert.equal(await changeUserPassword(`missing-${email}`, cliPassword), false);
});
