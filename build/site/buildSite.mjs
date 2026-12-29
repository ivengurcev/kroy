import { dirname, join, resolve } from 'node:path';
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, transform } from 'esbuild';
import { isValidPagePath, isValidPageRoutePattern } from '../../shared/pageFields.mjs';
import { pool } from '../../db/client.mjs';
import { getSiteFingerprint } from '../../db/siteFingerprint.mjs';
import { getPageTheme } from '../../site/themes/themeRegistry.mjs';
import { normalizeSiteContacts } from '../../db/siteContacts.mjs';
import { getCatalog } from '../../db/catalog.mjs';
import { getPublishedReviews } from '../../db/reviews.mjs';
import { getMediaPath } from '../../server/media/storage.mjs';
import generateSiteParts from './generateSiteParts.mjs';
import generateSiteRouting from './generateSiteRouting.mjs';
import createSiteSvgPlugin from './siteSvgPlugin.mjs';
import { assertMaterialPathsAvailable, createMaterialPages } from './createMaterialPages.mjs';
import { createClientPageRegistry } from './sitePageData.mjs';
import { attachMaterialLists } from '../../site/runtime/materialListData.mjs';
import { getSiteSeoContext, resolvePageMeta } from '../../shared/seo.mjs';
import { createRobots, createSitemap } from './seoFiles.mjs';
import { footerBlock, prepareSiteFooter } from '../../shared/footerSettings.mjs';
import { repairDocumentBlocks } from '../../shared/lexicalEditor.mjs';
import { listPageTemplates } from '../../db/pageTemplates.mjs';
import { projectPageLayouts } from '../../shared/pageTemplates.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CLIENT_ENTRY_PATH = join(ROOT, 'build', 'site', 'hydrateSite.jsx');
const DEFAULT_FAVICON_PATH = join(ROOT, 'design', 'oysite-brand-kit', 'icons', 'favicon.svg');
const SITE_PAGES_PATH = join(ROOT, 'dist', 'kroy', 'site-pages.mjs');
const SITE_THEME_PATH = join(ROOT, 'dist', 'kroy', 'site-theme.mjs');
const STAGING_DIR = join(ROOT, 'dist', 'kroy', 'staging');
const ASSET_BASE = '/_kroy/releases/__KROY_RELEASE__/assets';
const SITE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ASSET_LOADERS = {
    '.png': 'file',
    '.jpg': 'file',
    '.jpeg': 'file',
    '.webp': 'file',
    '.svg': 'file',
    '.gif': 'file',
    '.avif': 'file',
    '.woff': 'file',
    '.woff2': 'file',
    '.ttf': 'file',
    '.otf': 'file',
};

async function collectFiles(directory, extension, files = []) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) await collectFiles(path, extension, files);
        else if (entry.name.endsWith(extension)) files.push(path);
    }
    return files;
}

function getCssModulePaths(metafile) {
    return Object.keys(metafile.inputs)
        .filter((path) => path.endsWith('.module.css'))
        .sort();
}

function getCssSelectors(css) {
    const selectors = css
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/url\([^)]*\)/g, '')
        .replace(/"(?:\\.|[^"\\])*"/g, '')
        .replace(/'(?:\\.|[^'\\])*'/g, '');
    return new Set([...selectors.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((match) => match[1]));
}

async function validateStaticStyles(directory, assetBase, ssrCss, ssrMetafile, clientMetafile) {
    const cssPath = join(directory, 'assets', 'app.css');
    const css = await readFile(cssPath, 'utf8');
    if (!css.trim()) throw new Error('Клиентская таблица стилей app.css пуста.');
    if (css.includes(':global(')) {
        throw new Error('В app.css остались необработанные селекторы :global().');
    }

    const ssrModules = getCssModulePaths(ssrMetafile);
    const clientModules = getCssModulePaths(clientMetafile);
    if (JSON.stringify(ssrModules) !== JSON.stringify(clientModules)) {
        throw new Error('SSR и клиент загрузили разные наборы CSS Modules.');
    }

    const selectors = getCssSelectors(css);
    const missingSsrSelectors = [...getCssSelectors(ssrCss)].filter(
        (className) => !selectors.has(className)
    );
    if (missingSsrSelectors.length) {
        throw new Error(`В app.css отсутствуют SSR-селекторы: ${missingSsrSelectors.join(', ')}`);
    }

    const clientJs = await readFile(join(directory, 'assets', 'app.js'), 'utf8');
    const htmlFiles = await collectFiles(directory, '.html');
    if (!htmlFiles.length) throw new Error('SSR не создал HTML-страницы сайта.');

    for (const htmlPath of htmlFiles) {
        const html = await readFile(htmlPath, 'utf8');
        if (!html.includes(`href="${assetBase}/app.css"`)) {
            throw new Error(`Страница ${htmlPath} не подключает assets/app.css.`);
        }
        const classes = [...html.matchAll(/class="([^"]*)"/g)]
            .flatMap((match) => match[1].split(/\s+/))
            .filter(Boolean);
        const missingCss = classes.filter((className) => !selectors.has(className));
        if (missingCss.length) {
            throw new Error(`В app.css отсутствуют классы из ${htmlPath}: ${[...new Set(missingCss)].join(', ')}`);
        }
        const missingClient = classes.filter((className) => !clientJs.includes(className));
        if (missingClient.length) {
            throw new Error(`В app.js отсутствуют классы из ${htmlPath}: ${[...new Set(missingClient)].join(', ')}`);
        }
    }

    const rendererFiles = (await readdir(directory)).filter(
        (name) => name.startsWith('.site-renderer')
    );
    if (rendererFiles.length) {
        throw new Error(`В сборке остались временные SSR-файлы: ${rendererFiles.join(', ')}`);
    }
}
const siteSlug = process.argv[2];
let client;
let temporaryDirectory;

try {
    if (!siteSlug) {
        throw new Error('Укажите slug сайта: bun run site:build <slug>');
    }

    let site;
    let pageTemplates;
    let catalog;
    let publishedReviews;
    let sourceFingerprint;
    let pages;
    let allDetailTemplates;
    let detailTemplates;
    let publishedMaterials;
    let redirects;
    let deletedPages;
    let seoMedia;
    let separatorMedia;
    let seoContext;
    let transactionStarted = false;

    client = await pool.connect();

    try {
        await client.query(
            'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'
        );
        transactionStarted = true;

        const siteResult = await client.query(
            `SELECT id, slug, name, theme_id, theme_mode, theme_overrides, contact_settings, seo, separator_media_id, footer_settings, default_template_id
             FROM sites
             WHERE slug = $1`,
            [siteSlug]
        );
        site = siteResult.rows[0];

        if (!site) {
            throw new Error(`Сайт не найден: ${siteSlug}`);
        }
        if (site.separator_media_id) {
            const { rows } = await client.query(
                'SELECT filename, mime_type FROM media WHERE id = $1 AND site_id = $2',
                [site.separator_media_id, site.id],
            );
            separatorMedia = rows[0];
            if (!separatorMedia) throw new Error('Изображение разделителя не найдено');
        }
        sourceFingerprint = await getSiteFingerprint(site.id, client);
        pageTemplates = (await listPageTemplates(client, site.id)).map((template) => ({
            ...template, content: repairDocumentBlocks(template.content),
        }));

        const domainsResult = await client.query(
            `SELECT hostname
             FROM domains
             WHERE site_id = $1
             ORDER BY hostname`,
            [site.id]
        );

        if (domainsResult.rows.length === 0) {
            throw new Error(`У сайта ${site.slug} нет доменов`);
        }
        site.domains = domainsResult.rows.map(({ hostname }) => hostname);
        seoContext = getSiteSeoContext(site, domainsResult.rows.map(({ hostname }) => hostname), process.env);

        const pagesResult = await client.query(
            `SELECT id, site_id, path, title, content, seo, appearance, is_legal_document AS "isLegalDocument",
                    page_type AS type, route_param, data_source AS "dataSource", material_section_id AS "materialSectionId",
                    template_mode AS "templateMode", template_id AS "templateId",
                    render_mode AS "renderMode", system_key AS "systemKey"
             FROM pages
             WHERE site_id = $1
               AND deleted_at IS NULL
             ORDER BY path`,
            [site.id]
        );
        const detailTemplatesResult = await client.query(
            `SELECT detail.id, detail.path, detail.route_param, detail.content, detail.appearance,
                    detail.template_mode AS "templateMode", detail.template_id AS "templateId",
                    detail.detail_parent_id AS "detailParentId", list.material_section_id AS "materialSectionId"
             FROM pages detail
             JOIN pages list
               ON list.id = detail.detail_parent_id
              AND list.site_id = detail.site_id
             WHERE detail.site_id = $1
               AND detail.page_type = 'detail'
               AND detail.deleted_at IS NULL
               AND list.page_type = 'list'
               AND list.data_source = 'materials'
               AND list.deleted_at IS NULL
             ORDER BY detail.path`,
            [site.id],
        );
        const materialsResult = await client.query(
                `SELECT a.section_id AS section_id, a.slug, a.title, a.summary, a.status,
                        ${detailTemplatesResult.rows.length ? 'a.content,' : ''} m.filename AS cover_filename
                 FROM materials a
                 LEFT JOIN media m ON m.id = a.cover_media_id AND m.site_id = a.site_id
                 WHERE a.site_id = $1 AND a.status = 'published'
                 ORDER BY a.section_id, a.slug`,
                [site.id],
            );
        const redirectsResult = await client.query(
            `SELECT r.from_path, p.path, p.deleted_at
             FROM redirects r
             JOIN pages p
               ON p.id = r.page_id
              AND p.site_id = r.site_id
             WHERE r.site_id = $1
             ORDER BY r.from_path`,
            [site.id]
        );
        const deletedPagesResult = await client.query(
            `SELECT path, page_type
             FROM pages
             WHERE site_id = $1
               AND deleted_at IS NOT NULL
             ORDER BY path`,
            [site.id]
        );

        pages = pagesResult.rows.filter(({ type }) => type !== 'detail').map((page) => ({
            ...page, content: repairDocumentBlocks(page.content),
        }));
        allDetailTemplates = pagesResult.rows.filter(({ type }) => type === 'detail');
        detailTemplates = detailTemplatesResult.rows.map((template) => ({
            ...template, content: repairDocumentBlocks(template.content), routeParam: template.route_param,
        }));
        publishedMaterials = materialsResult.rows;
        redirects = redirectsResult.rows;
        deletedPages = deletedPagesResult.rows.filter(({ page_type }) => page_type !== 'detail');
        const imageIds = [...new Set([site.seo.imageId, ...pages.map((page) => page.seo?.imageId)].filter(Boolean))];
        const mediaResult = await client.query('SELECT id, filename FROM media WHERE site_id = $1 AND id = ANY($2::uuid[])', [site.id, imageIds]);
        seoMedia = mediaResult.rows;
        const imageUrls = new Map(seoMedia.map(({ id, filename }) => [id, `${ASSET_BASE}/seo/${filename}`]));
        site.seo.imageUrl = imageUrls.get(site.seo.imageId) ?? null;
        pages = pages.map((page) => ({ ...page, seo: { ...page.seo, imageUrl: imageUrls.get(page.seo?.imageId) ?? null } }));
        if (allDetailTemplates.some(({ path, route_param }) =>
            !isValidPageRoutePattern(path) || !path.endsWith(`/:${route_param}`)
        )) {
            throw new Error(`Сайт ${site.slug} содержит некорректный шаблон детального маршрута`);
        }

        catalog = await getCatalog(site.id, { includeHidden: false }, client);
        publishedReviews = await getPublishedReviews(site.id, client);
        await client.query('COMMIT');
        transactionStarted = false;
    } catch (error) {
        if (transactionStarted) {
            await client.query('ROLLBACK').catch(() => {});
        }

        throw error;
    } finally {
        client.release();
        client = undefined;
    }

    const publicPaths = [
        ...pages.map(({ path }) => path),
        ...redirects.flatMap(
            ({ from_path: from, path }) => [from, path]
        ),
        ...deletedPages.map(({ path }) => path),
    ];

    if (publicPaths.some((path) => !isValidPagePath(path))) {
        throw new Error(`Сайт ${site.slug} содержит некорректный публичный путь`);
    }
    if (!SITE_SLUG_PATTERN.test(site.slug)) {
        throw new Error(`Некорректный slug сайта: ${site.slug}`);
    }

    const materialRecords = publishedMaterials.map(({ cover_filename: coverFilename, ...material }) => ({
        ...material,
        coverUrl: coverFilename ? `${ASSET_BASE}/materials/${coverFilename}` : null,
    }));
    const materialsBySection = materialRecords.reduce((groups, material) => {
        (groups[material.section_id] ??= []).push(material);
        return groups;
    }, {});
    const materialPages = createMaterialPages(detailTemplates, materialsBySection);
    const materialTemplateIds = new Set(detailTemplates.map(({ id }) => id));
    assertMaterialPathsAvailable(materialPages, [
        ...pages.map(({ path }) => path),
        ...redirects.filter(({ deleted_at }) => deleted_at === null).map(({ from_path: path }) => path),
        ...allDetailTemplates.filter(({ id }) => !materialTemplateIds.has(id)).map(({ path }) => path),
    ]);
    const siteAppearance = { themeId: site.theme_id, themeMode: site.theme_mode, overrides: site.theme_overrides };
    const renderPages = attachMaterialLists([...pages, ...materialPages], materialsBySection, detailTemplates)
        .map(({ appearance = {}, ...page }) => ({
            ...page, meta: resolvePageMeta(site, page.systemKey ? { ...page, seo: { ...page.seo, indexing: 'deny' } } : page, page.record, seoContext),
            ...(Object.keys(appearance).length ? { theme: getPageTheme(siteAppearance, appearance) } : {}),
        }));
    const projected = projectPageLayouts(renderPages, site.default_template_id, pageTemplates, pages);
    const footer = prepareSiteFooter(site, site.footer_settings, pages);

    const preparedDirectory = join(STAGING_DIR, site.slug);
    temporaryDirectory = join(STAGING_DIR, `${site.slug}.tmp`);
    const previousDirectory = join(STAGING_DIR, `${site.slug}.previous`);
    const rendererPath = join(temporaryDirectory, '.site-renderer.mjs');

    await rm(temporaryDirectory, { recursive: true, force: true });
    await mkdir(temporaryDirectory, { recursive: true });
    await generateSiteParts(renderPages, site.slug, {
        layouts: projected.templates, footer: footerBlock(footer),
    });
    const pageRegistry = createClientPageRegistry(projected.pages);
    await writeFile(
        SITE_PAGES_PATH,
        `export const pages = ${JSON.stringify(pageRegistry)};\nexport const templates = ${JSON.stringify(projected.templates)};\n`
    );
    const theme = {
        ...getPageTheme(siteAppearance),
        separatorUrl: separatorMedia ? `${ASSET_BASE}/separator/${separatorMedia.filename}` : '',
        separatorMimeType: separatorMedia?.mime_type ?? null,
    };
    await writeFile(
        SITE_THEME_PATH,
        `export const theme = ${JSON.stringify(theme)};\n`
    );
    await writeFile(
        join(ROOT, 'dist', 'kroy', 'site-contacts.mjs'),
        `export const contacts = ${JSON.stringify(normalizeSiteContacts(site.contact_settings))};\n`
    );
    await writeFile(
        join(ROOT, 'dist', 'kroy', 'site-footer.mjs'),
        `export const footer = ${JSON.stringify(footer)};\n`
    );
    await writeFile(
        join(ROOT, 'dist', 'kroy', 'site-catalog.mjs'),
        `export const catalog = ${JSON.stringify(catalog)};\n`
    );
    const reviews = publishedReviews.map(({ mediaFilename, ...review }) => ({
        ...review,
        mediaUrl: mediaFilename ? `${ASSET_BASE}/reviews/${mediaFilename}` : null,
    }));
    await writeFile(
        join(ROOT, 'dist', 'kroy', 'site-reviews.mjs'),
        `export const reviews = ${JSON.stringify(reviews)};\n`
    );
    const ssrBuild = await build({
        entryPoints: [join(ROOT, 'build', 'site', 'renderSite.jsx')],
        outfile: rendererPath,
        bundle: true,
        minifySyntax: true,
        minifyWhitespace: true,
        minifyIdentifiers: false,
        packages: 'external',
        platform: 'node',
        format: 'esm',
        jsx: 'automatic',
        loader: {
            '.module.css': 'local-css',
            ...ASSET_LOADERS,
        },
        plugins: [createSiteSvgPlugin({ root: ROOT })],
        assetNames: '[name]-[hash]',
        publicPath: ASSET_BASE,
        metafile: true,
    });
    const ssrCssOutputs = Object.keys(ssrBuild.metafile.outputs).filter(
        (path) => path.endsWith('.css')
    );
    if (ssrCssOutputs.length !== 1) {
        throw new Error(`SSR создал неожиданное количество CSS-файлов: ${ssrCssOutputs.length}`);
    }
    const ssrCss = await readFile(resolve(ROOT, ssrCssOutputs[0]), 'utf8');

    const { default: renderSite } = await import(
        `${pathToFileURL(rendererPath).href}?${Date.now()}`
    );

    await renderSite(site, projected.pages, temporaryDirectory, ASSET_BASE);
    await writeFile(join(temporaryDirectory, 'dynamic-pages.json'), JSON.stringify({
        siteId: site.id, hostnames: site.domains,
        pages: renderPages.filter(({ renderMode }) => renderMode === 'dynamic')
            .map(({ id, path, systemKey }) => ({ id, path, systemKey })),
    }));
    await writeFile(join(temporaryDirectory, 'robots.txt'), createRobots(seoContext.origin));
    await writeFile(join(temporaryDirectory, 'sitemap.xml'), createSitemap(renderPages, seoContext));
    await writeFile(join(temporaryDirectory, 'source-fingerprint.json'), JSON.stringify({ fingerprint: sourceFingerprint }));
    await mkdir(join(temporaryDirectory, 'assets'), { recursive: true });
    if (separatorMedia) {
        const source = getMediaPath(site.id, separatorMedia.filename);
        if (!source) throw new Error('Некорректное изображение разделителя');
        await mkdir(join(temporaryDirectory, 'assets', 'separator'), { recursive: true });
        await copyFile(source, join(temporaryDirectory, 'assets', 'separator', separatorMedia.filename));
    }
    await mkdir(join(temporaryDirectory, 'assets', 'seo'), { recursive: true });
    for (const { filename } of seoMedia) {
        const source = getMediaPath(site.id, filename);
        if (!source) throw new Error(`Некорректное SEO-изображение: ${filename}`);
        await copyFile(source, join(temporaryDirectory, 'assets', 'seo', filename));
    }
    await mkdir(join(temporaryDirectory, 'assets', 'reviews'), { recursive: true });
    for (const review of publishedReviews) {
        if (!review.mediaFilename) continue;
        const source = getMediaPath(site.id, review.mediaFilename);
        if (!source) throw new Error(`Некорректное изображение отзыва: ${review.mediaId}`);
        await copyFile(source, join(temporaryDirectory, 'assets', 'reviews', review.mediaFilename));
    }
    await mkdir(join(temporaryDirectory, 'assets', 'materials'), { recursive: true });
    const materialCoverFilenames = [...new Set(publishedMaterials.map(({ cover_filename }) => cover_filename).filter(Boolean))];
    for (const filename of materialCoverFilenames) {
        const source = getMediaPath(site.id, filename);
        if (!source) throw new Error(`Некорректное изображение материала: ${filename}`);
        await copyFile(source, join(temporaryDirectory, 'assets', 'materials', filename));
    }
    await copyFile(DEFAULT_FAVICON_PATH, join(temporaryDirectory, 'assets', 'favicon.svg'));
    const appJsPath = join(temporaryDirectory, 'assets', 'app.js');
    const clientBuild = await build({
        entryPoints: [CLIENT_ENTRY_PATH],
        minifySyntax: true,
        minifyWhitespace: true,
        minifyIdentifiers: false,
        outfile: appJsPath,
        bundle: true,
        platform: 'browser',
        format: 'esm',
        jsx: 'automatic',
        loader: {
            '.module.css': 'local-css',
            ...ASSET_LOADERS,
        },
        plugins: [createSiteSvgPlugin({ root: ROOT })],
        assetNames: '[name]-[hash]',
        publicPath: ASSET_BASE,
        define: { 'process.env.NODE_ENV': '"production"' },
        metafile: true,
    });
    const appJs = await readFile(appJsPath, 'utf8');
    const transformed = await transform(appJs, {
        loader: 'js',
        format: 'esm',
        minifySyntax: true,
        minifyWhitespace: true,
        minifyIdentifiers: true,
    });
    if (transformed.warnings.length) {
        throw new Error(`Минификация app.js завершилась с предупреждениями: ${transformed.warnings.map(({ text }) => text).join('; ')}`);
    }
    await writeFile(appJsPath, transformed.code);
    await validateStaticStyles(
        temporaryDirectory,
        ASSET_BASE,
        ssrCss,
        ssrBuild.metafile,
        clientBuild.metafile
    );
    await generateSiteRouting(
        site.slug,
        redirects,
        deletedPages,
        join(temporaryDirectory, 'routing.json'),
        renderPages.map(({ path }) => path)
    );

    await rm(previousDirectory, { recursive: true, force: true });
    let previousMoved = false;

    try {
        await rename(preparedDirectory, previousDirectory);
        previousMoved = true;
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }

    try {
        await rename(temporaryDirectory, preparedDirectory);
        temporaryDirectory = undefined;
    } catch (error) {
        if (previousMoved) {
            await rename(previousDirectory, preparedDirectory);
        }
        throw error;
    }

    await rm(previousDirectory, { recursive: true, force: true });
    console.log(`Подготовлена версия сайта: ${preparedDirectory}`);
} catch (error) {
    if (temporaryDirectory) {
        await rm(temporaryDirectory, { recursive: true, force: true });
    }
    console.error(`Не удалось собрать сайт: ${error.message}`);
    process.exitCode = 1;
} finally {
    client?.release();
    await pool.end();
}
