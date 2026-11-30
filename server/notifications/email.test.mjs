import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSecureContext, TLSSocket } from 'node:tls';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const recipient = 'recipient@example.test';
const sender = 'sender@example.test';
const smtpKey = 'test-key-id';
const smtpSecret = 'test-key-secret';
const emailModule = new URL('./email.mjs', import.meta.url).href;
const cli = new URL('../../scripts/sendTestEmail.mjs', import.meta.url);

function runBun(args, port, ca) {
    return exec('bun', ['--no-env-file', ...args], {
        env: {
            ...process.env,
            SMTP_HOST: 'localhost',
            SMTP_PORT: String(port),
            SMTP_KEY_ID: smtpKey,
            SMTP_KEY_SECRET: smtpSecret,
            MAIL_FROM: sender,
            NODE_EXTRA_CA_CERTS: ca || '',
        },
        timeout: 15_000,
    });
}

test('Bun sends text and HTML over authenticated STARTTLS', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'oysite-smtp-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const cert = join(dir, 'cert.pem');
    const key = join(dir, 'key.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key,
        '-out', cert, '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'],
    { stdio: 'ignore' });
    const secureContext = createSecureContext({ key: await readFile(key), cert: await readFile(cert) });
    const server = createServer();
    const commands = [];
    const bodies = [];
    server.on('connection', (socket) => {
        t.after(() => socket.destroy());
        socket.write('220 localhost ESMTP\r\n');
        const startTLS = (chunk) => {
            const line = chunk.toString().trim();
            commands.push(line);
            if (line.startsWith('EHLO ')) socket.write('250-localhost\r\n250 STARTTLS\r\n');
            if (line !== 'STARTTLS') return;
            socket.off('data', startTLS);
            socket.write('220 Ready to start TLS\r\n');
            const tls = new TLSSocket(socket, { isServer: true, secureContext });
            tls.on('error', () => tls.destroy());
            let body = null;
            let buffer = '';
            tls.on('data', (data) => {
                buffer += data.toString();
                let end;
                while ((end = buffer.indexOf('\r\n')) !== -1) {
                    const line = buffer.slice(0, end);
                    buffer = buffer.slice(end + 2);
                    if (body && line !== '.') {
                        body.push(line);
                        continue;
                    }
                    if (body) {
                        bodies.push(body.join('\n'));
                        body = null;
                        tls.write('250 Message accepted\r\n');
                        continue;
                    }
                    commands.push(line);
                    if (line.startsWith('EHLO ')) tls.write('250-localhost\r\n250 AUTH PLAIN\r\n');
                    else if (line.startsWith('AUTH ')) tls.write('235 Authentication successful\r\n');
                    else if (line === 'DATA') {
                        body = [];
                        tls.write('354 End data with <CRLF>.<CRLF>\r\n');
                    } else if (line === 'QUIT') tls.end('221 Bye\r\n');
                    else tls.write('250 OK\r\n');
                }
            });
        };
        socket.on('data', startTLS);
    });
    server.listen(0, 'localhost');
    t.after(() => server.close());
    await once(server, 'listening');
    const port = server.address().port;
    await runBun(['--eval', `
        import { sendEmail } from ${JSON.stringify(emailModule)};
        await sendEmail(${JSON.stringify({
            to: recipient, subject: 'Order notification', text: 'Plain body', html: '<p>HTML body</p>',
            messageId: '<order-notification-id@oysite.ru>',
        })});
    `], port, cert);
    const { stdout } = await runBun([cli.pathname, recipient], port, cert);
    assert.match(stdout, /SMTP accepted/);
    assert.match(commands[0], /^EHLO /);
    assert.equal(commands[1], 'STARTTLS');
    assert.match(commands[2], /^EHLO /);
    assert.equal(commands[3], `AUTH PLAIN ${Buffer.from(`\0${smtpKey}\0${smtpSecret}`).toString('base64')}`);
    assert.ok(commands.includes(`MAIL FROM:<${sender}>`));
    assert.ok(commands.includes(`RCPT TO:<${recipient}>`));
    assert.match(bodies[0], /Message-ID: <order-notification-id@oysite\.ru>/i);
    assert.match(bodies[0], /Content-Type: multipart\/alternative/i);
    assert.match(bodies[0], /Plain body/);
    assert.match(bodies[0], /<p>HTML body<\/p>/);
    assert.match(bodies[1], /Subject: Oysite SMTP test/);
});

test('CLI refuses plaintext SMTP and does not expose raw failures', async (t) => {
    const server = createServer((socket) => {
        t.after(() => socket.destroy());
        socket.write('220 localhost ESMTP\r\n');
        socket.on('data', (data) => {
            const line = data.toString().trim();
            commands.push(line);
            if (line.startsWith('EHLO ')) socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
            else socket.write(`454 ${smtpSecret} ${recipient} sensitive-reply\r\n`);
        });
    });
    const commands = [];
    server.listen(0, 'localhost');
    t.after(() => server.close());
    await once(server, 'listening');
    await assert.rejects(runBun([cli.pathname, recipient], server.address().port), (error) => {
        assert.equal(error.code, 1);
        assert.match(error.stderr, /SMTP send failed/);
        assert.doesNotMatch(error.stderr, /test-key|recipient@example\.test|sensitive-reply/);
        return true;
    });
    assert.match(commands[0], /^EHLO /);
    assert.deepEqual(commands.slice(1), ['STARTTLS']);
});
