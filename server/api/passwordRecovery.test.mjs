import assert from 'node:assert/strict';
import test from 'node:test';
import { postPasswordReset, postPasswordResetRequest } from './passwordRecovery.mjs';

function context(body) {
    const raw = new Request('https://demo.example.test/api/password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    return {
        req: { raw, header: (name) => raw.headers.get(name) },
        json: (data, status, headers) => Response.json(data, { status, headers }),
    };
}

test('request response stays generic even after the email quota is reached', async () => {
    const origin = process.env.PASSWORD_RESET_ORIGIN;
    delete process.env.PASSWORD_RESET_ORIGIN;
    try {
        for (const email of ['one@example.test', ' ONE@example.test ', 'one@example.test',
            'one@example.test', 'two@example.test']) {
            const response = await postPasswordResetRequest(context({ email }));
            assert.equal(response.status, 202);
            assert.equal(response.headers.get('Cache-Control'), 'no-store');
            assert.deepEqual(await response.json(), { ok: true });
        }
        for (let i = 0; i < 5; i += 1) {
            assert.equal((await postPasswordResetRequest(context({ email: 'two@example.test' }))).status, 202);
        }
        const response = await postPasswordResetRequest(context({ email: 'three@example.test' }));
        assert.equal(response.status, 429);
        assert.ok(Number(response.headers.get('Retry-After')) > 0);
    } finally {
        if (origin !== undefined) process.env.PASSWORD_RESET_ORIGIN = origin;
    }
});

test('reset rejects empty passwords and limits invalid token submissions', async () => {
    const badPassword = await postPasswordReset(context({ token: 'invalid', password: '' }));
    assert.deepEqual(await badPassword.json(), { error: 'invalid_password' });
    for (let i = 0; i < 19; i += 1) {
        const response = await postPasswordReset(context({ token: 'invalid', password: 'test-password' }));
        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), { error: 'invalid_token' });
    }
    assert.equal((await postPasswordReset(context({ token: 'invalid', password: 'test-password' }))).status, 429);
});
