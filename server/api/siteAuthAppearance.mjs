import { pool } from '../../db/client.mjs';
import { getSiteTheme } from '../../db/siteThemes.mjs';
import { listPageTemplates } from '../../db/pageTemplates.mjs';
import { getPageTheme } from '../../site/themes/themeRegistry.mjs';
import { resolvePageTemplate, splitTemplateContent } from '../../shared/pageTemplates.mjs';
import { normalizeImageSource } from '../../shared/imageSource.mjs';
import getCurrentSite from './siteContext.mjs';
import { noStore } from './authRequests.mjs';

export default async function getSiteAuthAppearance(c) {
    const site = await getCurrentSite(c);
    if (!site) return c.json(null, 200, noStore);

    const [settings, templates, { rows: [home] }] = await Promise.all([
        getSiteTheme(site.id),
        listPageTemplates(pool, site.id),
        pool.query(`SELECT s.default_template_id, p.content, p.template_mode AS "templateMode", p.template_id AS "templateId"
            FROM sites s LEFT JOIN pages p ON p.site_id = s.id AND p.path = '/' AND p.deleted_at IS NULL
            WHERE s.id = $1`, [site.id]),
    ]);
    if (!home || !settings) return c.json(null, 200, noStore);

    const template = templates.some(({ isMain }) => isMain)
        ? resolvePageTemplate(home, home.default_template_id, templates)
        : null;
    const { before, after } = template ? splitTemplateContent(template) : { before: [], after: [] };
    const logo = [...before, ...(home.content ?? []), ...after]
        .filter((block) => block.part === '@kroy/header')
        .map((block) => normalizeImageSource(block.props?.logo))
        .find(Boolean);

    return c.json({ name: site.name, logo: logo ?? null, theme: getPageTheme(settings) }, 200, noStore);
}
