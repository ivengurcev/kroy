import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRemoteHost, run, runRemoteScript } from './remoteUtils.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const [target, ...args] = process.argv.slice(2);

function usage() {
    console.error('Использование: bun run deploy app | bun run deploy site <slug>');
}

if (target === 'app' && args.length === 0) {
    getRemoteHost();
    const ansibleArgs = [
        '-i', join(ROOT, 'infra', 'ansible', 'inventory'),
        join(ROOT, 'infra', 'ansible', 'kroy-deploy.yml'),
    ];
    if (process.stdin.isTTY
        && process.env.ANSIBLE_BECOME_ASK_PASS === undefined
        && !process.env.ANSIBLE_BECOME_PASSWORD_FILE) {
        ansibleArgs.push('--ask-become-pass');
    }

    process.exitCode = await run(
        'ansible-playbook',
        ansibleArgs,
        { cwd: ROOT },
    );
} else if (target === 'site' && args.length === 1 && SITE_SLUG_PATTERN.test(args[0])) {
    const host = getRemoteHost();
    process.exitCode = await runRemoteScript(host, 'site:publish', args);
} else {
    usage();
    process.exitCode = 1;
}
