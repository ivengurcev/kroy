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

test('requests without a resolvable site return a generic response and are rate limited', async () => {
    for (let i = 0; i < 10; i += 1) {
        const response = await postPasswordResetRequest(context({ email: 'one@example.test' }));
        assert.equal(response.status, 202);
        assert.equal(response.headers.get('Cache-Control'), 'no-store');
        assert.deepEqual(await response.json(), { ok: true });
    }
    const response = await postPasswordResetRequest(context({ email: 'two@example.test' }));
    assert.equal(response.status, 429);
    assert.ok(Number(response.headers.get('Retry-After')) > 0);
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
