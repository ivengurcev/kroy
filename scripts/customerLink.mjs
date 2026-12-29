import { parseArgs } from 'node:util';
import { pool } from '../db/client.mjs';
import { generateCustomerLink, inspectCustomerLink, revokeCustomerLink } from '../db/customerLinks.mjs';
import { normalizeEmail } from '../db/users.mjs';
import isValidHostname from '../build/nginx/isValidHostname.mjs';
import { customerAccessLink } from '../server/authLink.mjs';

const usage = `Использование:
  bun run customer:link generate <slug> <email> <hostname> [--show-link]
  bun run customer:link status <slug> <email>
  bun run customer:link revoke <slug> <email>`;

async function main() {
    const { values, positionals: [action, slug, email, hostname, ...extra] } = parseArgs({
        args: process.argv.slice(2), allowPositionals: true,
        options: { 'show-link': { type: 'boolean' }, help: { type: 'boolean' } },
    });
    if (values.help) return console.log(usage);
    if (!slug || !email?.trim() || extra.length
        || (action === 'generate' ? !isValidHostname(hostname)
            : !['status', 'revoke'].includes(action) || hostname || values['show-link'])) {
        console.error(usage);
        process.exitCode = 1;
        return;
    }
    const { rows: [member] } = await pool.query(`SELECT sm.site_id, sm.user_id FROM site_memberships sm
        JOIN sites s ON s.id = sm.site_id JOIN users u ON u.id = sm.user_id
        WHERE s.slug = $1 AND lower(u.email) = $2`, [slug, normalizeEmail(email)]);
    if (!member) {
        console.error('Участник сайта не найден.');
        process.exitCode = 1;
        return;
    }
    const { site_id: siteId, user_id: userId } = member;
    if (action === 'status') {
        console.log(JSON.stringify(await inspectCustomerLink(siteId, userId)));
    } else if (action === 'revoke') {
        console.log(await revokeCustomerLink(siteId, userId) ? 'Ссылка отозвана.' : 'Действующая ссылка отсутствует.');
    } else {
        const result = await generateCustomerLink(siteId, userId, hostname, { showLink: values['show-link'] });
        if (!result) {
            console.error('Ссылка недоступна: проверьте аккаунт и исходный домен. При смене email сначала отзовите прежнюю ссылку.');
            process.exitCode = 1;
        } else {
            console.log(result.token ? customerAccessLink(result.hostname, result.token).href : 'Ссылка готова.');
        }
    }
}

try {
    await main();
} catch {
    console.error('Не удалось выполнить команду. Проверьте параметры, подключение к БД и CUSTOMER_LINK_ENCRYPTION_KEY.');
    process.exitCode = 1;
} finally {
    await pool.end();
}
