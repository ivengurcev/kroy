import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { pool } from './client.mjs';
import { savePaymentIntegration, deletePaymentSecretKey } from './sitePaymentIntegrations.mjs';
import postPage from '../server/api/postPage.mjs';
import patchPage from '../server/api/patchPage.mjs';
import putPage from '../server/api/putPage.mjs';
import deletePage from '../server/api/deletePage.mjs';
import getSitePreview from '../server/api/getSitePreview.mjs';
import { getCustomerAccessPage } from '../server/api/customerAccess.mjs';
import { renderNginxConfig } from '../build/nginx/generateNginxConfig.mjs';
import { getPublishedDynamicPage } from '../server/api/sitePublicationState.mjs';
import { MY_ORDERS_KEY, MY_ORDERS_PATH } from '../shared/systemPages.mjs';

after(() => pool.end());

test('provisions and protects a single dynamic page and builds an exact published shell', { timeout: 30_000 }, async (t) => {
    if (process.env.RUN_SYSTEM_PAGE_TESTS !== '1') return t.skip('Requires an isolated system pages database');
    assert.match(process.env.SYSTEM_PAGE_TEST_DATABASE || '', /test/);
    assert.equal((await pool.query('SELECT current_database()')).rows[0].current_database, process.env.SYSTEM_PAGE_TEST_DATABASE);
    const slug = `system-test-${randomUUID()}`;
    const hostname = `${slug}.example.org`;
    const { rows: [site] } = await pool.query('INSERT INTO sites (slug, name, seo) VALUES ($1, $2, $3) RETURNING id, slug',
        [slug, 'Проверочный сайт', { primaryDomain: hostname }]);
    site.hostname = hostname;
    const staging = join('dist', 'kroy', 'staging', slug);
    const scratch = await mkdtemp(join(tmpdir(), 'kroy-system-publication-'));
    t.after(async () => {
        await pool.query('DELETE FROM redirects WHERE site_id = $1', [site.id]);
        await pool.query('DELETE FROM pages WHERE site_id = $1', [site.id]);
        await pool.query('DELETE FROM domains WHERE site_id = $1', [site.id]);
        await pool.query('DELETE FROM sites WHERE id = $1', [site.id]);
        await rm(staging, { recursive: true, force: true });
        await rm(scratch, { recursive: true, force: true });
    });
    await pool.query('INSERT INTO domains (site_id, hostname) VALUES ($1, $2)', [site.id, hostname]);
    await pool.query(`INSERT INTO page_templates (site_id, name, slot_index, is_main) VALUES ($1, 'Основной', 0, true)`, [site.id]);
    const { rows: [ordinary] } = await pool.query(`INSERT INTO pages (site_id, path, title, content)
        VALUES ($1, '/', 'Главная', '[]') RETURNING id`, [site.id]);
    await pool.query(`INSERT INTO redirects (site_id, from_path, page_id) VALUES ($1, '/old-home', $2), ($1, $3, $2)`,
        [site.id, ordinary.id, MY_ORDERS_PATH]);
    const integration = { payformDomain: 'test.payform.ru', secretKey: 'fixture-only-key' };
    const systemPage = async () => (await pool.query('SELECT id, path, content, render_mode FROM pages WHERE site_id = $1 AND system_key = $2',
        [site.id, MY_ORDERS_KEY])).rows[0];
    await savePaymentIntegration(site.id, 'prodamus', integration);
    assert.equal(await systemPage(), undefined, 'preserves a conflicting redirect');
    await pool.query('DELETE FROM redirects WHERE site_id = $1 AND from_path = $2', [site.id, MY_ORDERS_PATH]);
    await Promise.all([savePaymentIntegration(site.id, 'prodamus', integration), savePaymentIntegration(site.id, 'prodamus', integration)]);
    const system = await systemPage();
    assert.equal(system.path, MY_ORDERS_PATH);
    assert.equal(system.render_mode, 'dynamic');
    await deletePaymentSecretKey(site.id, 'prodamus');
    assert.equal((await systemPage()).id, system.id);

    const context = (id, body) => ({
        req: { url: `https://${hostname}`, header: (name) => name === 'Host' ? hostname : undefined,
            param: () => id, json: async () => body },
        json: (value, status = 200) => ({ value, status }),
        html: (value, status = 200) => ({ value, status }),
    });
    assert.equal((await postPage(context(null, { title: 'Дубликат', path: MY_ORDERS_PATH }))).status, 409);
    assert.equal((await postPage(context(null, { title: 'Обход', path: '/test', systemKey: MY_ORDERS_KEY }))).status, 400);
    assert.equal((await patchPage(context(system.id, { path: '/moved' }))).status, 409);
    assert.equal((await deletePage(context(system.id))).status, 409);
    assert.equal((await putPage(context(system.id, { content: [] }))).status, 400);
    assert.equal((await putPage(context(system.id, { content: [...system.content, ...system.content] }))).status, 400);
    assert.equal((await putPage(context(ordinary.id, { content: system.content }))).status, 400);
    const [block] = system.content;
    const edited = { ...block, props: { title: 'Мои опубликованные заказы' } };
    assert.deepEqual((await putPage(context(system.id, { content: [edited] }))).content, [edited]);
    const preview = await getSitePreview(context());
    assert.equal(preview.value.pages[MY_ORDERS_PATH].content[0].props.title, edited.props.title);
    assert.doesNotMatch(JSON.stringify(preview.value), /100003|Товар из каталога/);

    const options = { nginxDir: join(scratch, 'nginx'), sitesDir: join(scratch, 'sites') };
    assert.equal(await getPublishedDynamicPage(site, MY_ORDERS_KEY, options), null);
    assert.match((await getCustomerAccessPage(context(), options)).value, /data-orders-published="false"/);
    const build = spawnSync(process.execPath, ['--no-env-file', 'scripts/buildSite.mjs', slug], { encoding: 'utf8' });
    assert.equal(build.status, 0, build.stderr || build.stdout);
    const releaseId = '20261229000100000';
    const release = join(options.sitesDir, slug, releaseId);
    await mkdir(join(options.nginxDir, 'sites'), { recursive: true });
    await cp(staging, release, { recursive: true });
    const routing = JSON.parse(await readFile(join(release, 'routing.json'), 'utf8'));
    const nginx = renderNginxConfig(slug, [hostname], { routing, releaseId, siteRoot: `${slug}/${releaseId}` });
    await writeFile(join(options.nginxDir, 'sites', `${slug}.conf`), nginx);
    assert.ok(nginx.includes('try_files $uri $uri/ $uri/index.html =404;'));
    assert.match(nginx, /\/old-home/);
    assert.deepEqual(await getPublishedDynamicPage(site, MY_ORDERS_KEY, options), { id: system.id, path: MY_ORDERS_PATH, systemKey: MY_ORDERS_KEY });
    const access = (await getCustomerAccessPage(context(), options)).value;
    assert.match(access, /data-orders-published="true"/);
    assert.match(access, /location\.replace\("\/my-orders"\)/);
    assert.equal(await getPublishedDynamicPage({ ...site, hostname: 'other.example.test' }, MY_ORDERS_KEY, options), null);
    const shell = await readFile(join(release, 'my-orders', 'index.html'), 'utf8');
    assert.match(shell, /Мои опубликованные заказы/);
    assert.match(shell, /noindex/);
    assert.match(shell, /Загружаем заказы/);
    assert.doesNotMatch(shell, /100003|Товар из каталога/);
    assert.doesNotMatch(await readFile(join(release, 'sitemap.xml'), 'utf8'), /my-orders/);
    assert.match(await readFile(join(release, 'index.html'), 'utf8'), /app\.js/);
});
