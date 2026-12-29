import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import nodemailer from 'nodemailer';
import { pool } from './client.mjs';
import { issueSiteInvitation } from './siteInvitations.mjs';
import { createUser, findUserByEmail } from './users.mjs';
import { postSiteInvitationAccept, postSiteInvitationLookup } from '../server/api/siteInvitations.mjs';
import auth, { hasAccess } from '../server/auth.mjs';

after(() => pool.end());

function context(host, body, forwardedHost = host) {
    const raw = new Request('https://untrusted.example/api/site-invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Host: host, 'X-Forwarded-Host': forwardedHost },
        body: JSON.stringify(body),
    });
    return {
        req: { raw, header: (name) => raw.headers.get(name) },
        json: (data, status, headers) => Response.json(data, { status, headers }),
    };
}

async function assertResponse(response, status, body) {
    assert.equal(response.status, status);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await response.json(), body);
}

test('site invitations are emailed, site-bound, replaceable, and redeemed once', { timeout: 10_000 }, async (t) => {
    if (process.env.RUN_SITE_INVITATION_INTEGRATION_TESTS !== '1') {
        return t.skip('Requires an explicitly isolated site invitation database');
    }
    assert.match(process.env.SITE_INVITATION_TEST_DATABASE || '', /test/);
    assert.equal((await pool.query('SELECT current_database()')).rows[0].current_database,
        process.env.SITE_INVITATION_TEST_DATABASE);

    const suffix = randomUUID();
    const slug = `invite-${suffix}`;
    const host = `${slug}.example.test`;
    const otherHost = `other-${slug}.example.test`;
    const email = `admin-${suffix}@example.test`;
    const tampered = `tampered-${suffix}@example.test`;
    const duplicate = `duplicate-${suffix}@example.test`;
    const passwordless = `passwordless-${suffix}@example.test`;
    const privileged = `privileged-${suffix}@example.test`;
    const blocked = `blocked-${suffix}@example.test`;
    const password = 'invited administrator password';
    const { rows: [site, otherSite] } = await pool.query(`INSERT INTO sites (slug, name, seo)
        VALUES ($1, 'Target site', $3), ($2, 'Other site', '{}') RETURNING id`,
        [slug, `other-${slug}`, { primaryDomain: host }]);
    const siteIds = [site.id, otherSite.id];
    t.after(async () => {
        await pool.query('DELETE FROM site_memberships WHERE site_id = ANY($1::uuid[])', [siteIds]);
        await pool.query('DELETE FROM domains WHERE site_id = ANY($1::uuid[])', [siteIds]);
        await pool.query('DELETE FROM sites WHERE id = ANY($1::uuid[])', [siteIds]);
        await pool.query('DELETE FROM users WHERE lower(email) = ANY($1::text[])',
            [[email, tampered, duplicate, passwordless, privileged, blocked]]);
    });
    await pool.query(`INSERT INTO domains (site_id, hostname) VALUES ($1, $3), ($1, $4), ($2, $5)`,
        [site.id, otherSite.id, host, `a-${slug}.example.test`, otherHost]);

    for (const name of ['SMTP_KEY_ID', 'SMTP_KEY_SECRET', 'MAIL_FROM']) {
        const previous = process.env[name];
        process.env[name] = 'test@example.test';
        t.after(() => {
            if (previous === undefined) delete process.env[name];
            else process.env[name] = previous;
        });
    }
    const messages = [];
    let deliveryFails = false;
    t.mock.method(nodemailer, 'createTransport', () => ({
        async sendMail(message) {
            if (deliveryFails) throw Object.assign(new Error('Private SMTP details'), { code: 'EMESSAGE' });
            messages.push(message);
        },
    }));
    const { inviteSiteAdmin } = await import('../scripts/inviteSiteAdmin.mjs');
    assert.match(await inviteSiteAdmin(slug, 'bad..email@example.test'), /корректный email/);
    assert.match(await inviteSiteAdmin(`missing-${slug}`, email), /не найден/);
    assert.equal(messages.length, 0);

    const sendInvite = async () => {
        assert.equal(await inviteSiteAdmin(slug, ` ${email.toUpperCase()} `), null);
        assert.equal(messages.at(-1).to, email);
        const link = new URL(messages.at(-1).text.split('\n')[1]);
        assert.equal(link.origin, `https://${host}`);
        assert.equal(link.pathname + link.search, '/auth/signin?invitation=accept');
        return new URLSearchParams(link.hash.slice(1)).get('token');
    };
    const expired = await sendInvite();
    const hash = createHash('sha256').update(`${site.id}:${expired}`).digest('hex');
    const { rows: [stored] } = await pool.query(`SELECT token_hash, email,
        extract(epoch FROM expires_at - clock_timestamp())::float8 AS remaining
        FROM site_invitations WHERE site_id = $1`, [site.id]);
    assert.equal(stored.token_hash, hash);
    assert.equal(stored.email, email);
    assert.ok(stored.remaining > 604790 && stored.remaining <= 604800);
    await pool.query(`UPDATE site_invitations SET expires_at = clock_timestamp() - interval '1 second'
        WHERE token_hash = $1`, [hash]);
    await assertResponse(await postSiteInvitationLookup(context(host, { token: expired })), 410, { error: 'expired_token' });
    await assertResponse(await postSiteInvitationAccept(context(host, { token: expired, password })), 410, { error: 'expired_token' });
    assert.equal(await findUserByEmail(email), null);

    const superseded = await sendInvite();
    deliveryFails = true;
    await assert.rejects(inviteSiteAdmin(slug, email), { message: 'SMTP send failed EMESSAGE' });
    deliveryFails = false;
    const token = await sendInvite();
    const payload = { token, email: tampered, password };
    await assertResponse(await postSiteInvitationLookup(context(host, { token: superseded })), 410, { error: 'superseded_token' });
    await assertResponse(await postSiteInvitationAccept(context(host, { ...payload, token: superseded })), 410, { error: 'superseded_token' });
    await assertResponse(await postSiteInvitationLookup(context(host, { token: randomBytes(32).toString('base64url') })), 400, { error: 'invalid_token' });
    await assertResponse(await postSiteInvitationLookup(context(otherHost, { token }, host)), 400, { error: 'invalid_token' });
    await assertResponse(await postSiteInvitationAccept(context(otherHost, payload, host)), 400, { error: 'invalid_token' });
    await assertResponse(await postSiteInvitationLookup(context(`${host.toUpperCase()}:8443`, payload)), 200, { email });

    const concurrent = await Promise.all([
        postSiteInvitationAccept(context(host, payload)),
        postSiteInvitationAccept(context(host, payload)),
    ]);
    concurrent.sort((a, b) => a.status - b.status);
    await assertResponse(concurrent[0], 200, { ok: true });
    await assertResponse(concurrent[1], 409, { error: 'consumed_token' });
    await assertResponse(await postSiteInvitationLookup(context(host, { token })), 409, { error: 'consumed_token' });
    await assertResponse(await postSiteInvitationAccept(context(host, payload)), 409, { error: 'consumed_token' });
    assert.equal(await findUserByEmail(tampered), null);
    assert.match(await inviteSiteAdmin(slug, email.toUpperCase()), /уже существует/);
    assert.equal(messages.length, 3);

    const { providers: [{ authorize }] } = auth({ AUTH_URL: '/auth', CredentialsProvider: (options) => options });
    const identity = await authorize({ email, password });
    assert.equal(identity?.email, email);
    assert.equal(identity.is_superadmin, false);
    assert.equal(await authorize({ email, password: 'wrong password' }), null);
    assert.equal(await hasAccess(identity, {}, context(host, {})), true);
    assert.equal(await hasAccess(identity, {}, context(otherHost, {})), false);
    assert.deepEqual((await pool.query('SELECT site_id, role FROM site_memberships WHERE user_id = $1',
        [identity.id])).rows, [{ site_id: site.id, role: 'admin' }]);

    const duplicateToken = await issueSiteInvitation(duplicate, site.id);
    const existing = await createUser({ email: duplicate.toUpperCase(), password: 'existing user password' });
    await assertResponse(await postSiteInvitationAccept(context(host, { token: duplicateToken, password })), 409, { error: 'email_exists' });
    await assertResponse(await postSiteInvitationLookup(context(host, { token: duplicateToken })), 200, { email: duplicate });
    assert.equal(await hasAccess(await authorize({ email: existing.email, password: 'existing user password' }), {}, context(host, {})), false);

    const { rows: [buyer] } = await pool.query(`INSERT INTO users (email, phone)
        VALUES ($1, '+15555550199') RETURNING id`, [passwordless]);
    await pool.query(`INSERT INTO site_memberships (site_id, user_id, role)
        VALUES ($1, $3, 'customer'), ($2, $3, 'customer')`, [site.id, otherSite.id, buyer.id]);
    const [buyerToken, otherToken] = await Promise.all([
        issueSiteInvitation(passwordless, site.id),
        issueSiteInvitation(passwordless, otherSite.id),
    ]);
    await assertResponse(await postSiteInvitationAccept(context(host, { token: buyerToken, password })), 200, { ok: true });
    await assertResponse(await postSiteInvitationAccept(context(otherHost, { token: otherToken, password: 'different password' })),
        409, { error: 'email_exists' });
    assert.equal(await authorize({ email: passwordless, password: 'different password' }), null);
    const activated = await authorize({ email: passwordless, password });
    assert.equal(activated.id, buyer.id);
    assert.equal(activated.sessionVersion, 1);
    assert.equal(await hasAccess(activated, {}, context(host, {})), true);
    assert.equal(await hasAccess(activated, {}, context(otherHost, {})), false);
    assert.deepEqual((await pool.query('SELECT phone FROM users WHERE id = $1', [buyer.id])).rows, [{ phone: '+15555550199' }]);
    assert.deepEqual(new Map((await pool.query('SELECT site_id, role FROM site_memberships WHERE user_id = $1',
        [buyer.id])).rows.map(({ site_id, role }) => [site_id, role])), new Map([[site.id, 'admin'], [otherSite.id, 'customer']]));

    await pool.query(`INSERT INTO users (email, status, is_superadmin)
        VALUES ($1, 'active', true), ($2, 'blocked', false)`, [privileged, blocked]);
    assert.equal(await issueSiteInvitation(privileged, site.id), null);
    assert.equal(await issueSiteInvitation(blocked, site.id), null);
});
