import isValidHostname from '../build/nginx/isValidHostname.mjs';
import { pool } from '../db/client.mjs';
import { issueSiteInvitation } from '../db/siteInvitations.mjs';
import { normalizeEmail } from '../db/users.mjs';
import authLink from '../server/authLink.mjs';
import { EmailDeliveryError, sendEmail } from '../server/notifications/email.mjs';

export async function inviteSiteAdmin(slug, address) {
    const email = normalizeEmail(address);
    const [local, domain, extra] = email.split('@');
    if (email.length > 254 || local.length > 64 || extra !== undefined || !isValidHostname(domain)
        || !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(local)) {
        return 'Введите корректный email.';
    }

    const { rows: [site] } = await pool.query(`SELECT s.id, d.hostname
        FROM sites s LEFT JOIN LATERAL (
            SELECT hostname FROM domains WHERE site_id = s.id AND ($2 OR hostname NOT LIKE '%.localhost')
            ORDER BY (hostname LIKE '%.localhost') DESC,
                (hostname = s.seo->>'primaryDomain') DESC NULLS LAST, hostname
            LIMIT 1
        ) d ON true WHERE s.slug = $1`, [slug, process.env.NODE_ENV === 'development']);
    if (!site) return 'Сайт с таким slug не найден.';
    if (!isValidHostname(site.hostname)) return 'У сайта нет подходящего домена для ссылки-приглашения.';

    const link = authLink(site.hostname, 'invitation=accept');
    const token = await issueSiteInvitation(email, site.id);
    if (!token) return 'Пользователь с таким email уже существует и не может принять приглашение. Для аккаунта с паролем используйте site:user:add.';

    link.hash = new URLSearchParams({ token }).toString();
    await sendEmail({
        to: email,
        subject: 'Приглашение администратора Oysite',
        text: `Вас пригласили управлять сайтом ${site.hostname}. Чтобы принять приглашение и задать пароль, откройте ссылку:\n${link.href}\n\n`
            + 'Ссылка действует 7 дней и используется один раз.',
    });
    return null;
}

if (import.meta.main) {
    const [slug, email, ...extra] = process.argv.slice(2);
    try {
        const error = !slug || !email?.trim() || extra.length
            ? 'Использование: bun run site:invite <slug> <email>'
            : await inviteSiteAdmin(slug, email);
        if (error) {
            console.error(error);
            process.exitCode = 1;
        } else {
            console.log('SMTP принял письмо с приглашением.');
        }
    } catch (error) {
        console.error(error instanceof EmailDeliveryError
            ? `Не удалось отправить приглашение: ${error.message}`
            : 'Не удалось создать приглашение.');
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}
