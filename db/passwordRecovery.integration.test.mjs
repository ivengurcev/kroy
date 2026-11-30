import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import { pool } from './client.mjs';
import { issuePasswordReset, resetPassword } from './passwordRecovery.mjs';
import { createUser } from './users.mjs';
import auth from '../server/auth.mjs';

after(() => pool.end());

test('password reset tokens are hashed, expiring, replaceable and single-use', async (t) => {
    if (process.env.RUN_PASSWORD_RECOVERY_INTEGRATION_TESTS !== '1') {
        return t.skip('Requires an explicitly isolated password recovery database');
    }
    assert.match(process.env.PASSWORD_RECOVERY_TEST_DATABASE || '', /test/);
    assert.equal((await pool.query('SELECT current_database()')).rows[0].current_database,
        process.env.PASSWORD_RECOVERY_TEST_DATABASE);
    const originalPassword = 'original test password';
    const newPassword = 'new test password';
    const { id, email } = await createUser({ email: `${randomUUID()}@example.test`, password: originalPassword });
    t.after(() => pool.query('DELETE FROM users WHERE id = $1', [id]));

    assert.equal(await issuePasswordReset(`missing-${email}`), null);
    const superseded = await issuePasswordReset(email);
    const expired = await issuePasswordReset(email.toUpperCase());
    const { rows: [record] } = await pool.query(`SELECT password_reset_token_hash AS hash,
        extract(epoch FROM password_reset_expires_at - clock_timestamp())::float8 AS remaining
        FROM users WHERE id = $1`, [id]);
    assert.equal(record.hash, createHash('sha256').update(expired).digest('hex'));
    assert.ok(record.remaining > 1790 && record.remaining <= 1800);
    assert.equal(await resetPassword(superseded, newPassword), false);
    await pool.query(`UPDATE users SET password_reset_expires_at = clock_timestamp() - interval '1 second'
        WHERE id = $1`, [id]);
    assert.equal(await resetPassword(expired, newPassword), false);
    assert.equal(await resetPassword(randomBytes(32).toString('base64url'), newPassword), false);
    assert.equal(await resetPassword('malformed', newPassword), false);

    const { providers: [{ authorize }] } = auth({ AUTH_URL: '/auth', CredentialsProvider: (options) => options });
    assert.ok(await authorize({ email, password: originalPassword }));
    const valid = await issuePasswordReset(email);
    assert.deepEqual((await Promise.all([
        resetPassword(valid, newPassword),
        resetPassword(valid, newPassword),
    ])).sort(), [false, true]);
    assert.equal(await resetPassword(valid, originalPassword), false);
    assert.equal(await authorize({ email, password: originalPassword }), null);
    assert.equal((await authorize({ email, password: newPassword })).id, id);
    assert.deepEqual((await pool.query(`SELECT password_reset_token_hash, password_reset_expires_at
        FROM users WHERE id = $1`, [id])).rows[0], {
        password_reset_token_hash: null,
        password_reset_expires_at: null,
    });
});
