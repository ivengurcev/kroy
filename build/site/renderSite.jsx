import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { renderToString } from 'react-dom/server';
import { isValidPagePath } from '../../shared/pageFields.mjs';
import SiteApp from '../../site/runtime/SiteApp.jsx';
import { parts, partMetadata, widgets } from '../../dist/kroy/site-parts.mjs';
import { pages as pageRegistry, templates } from '../../dist/kroy/site-pages.mjs';
import { theme } from '../../dist/kroy/site-theme.mjs';
import { contacts } from '../../dist/kroy/site-contacts.mjs';
import { footer } from '../../dist/kroy/site-footer.mjs';
import { catalog } from '../../dist/kroy/site-catalog.mjs';
import { reviews } from '../../dist/kroy/site-reviews.mjs';
import { serializePagePayload } from './sitePageData.mjs';
import SeoHead from '../../site/runtime/SeoHead.jsx';

const DIST_DIR = resolve('dist');
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function getOutputPath(siteDirectory, pagePath) {
    if (!isValidPagePath(pagePath)) {
        throw new Error(`Некорректный путь страницы: ${pagePath}`);
    }

    const segments = pagePath === '/' ? [] : pagePath.slice(1).split('/');

    const outputPath = resolve(siteDirectory, ...segments, 'index.html');

    if (!outputPath.startsWith(`${siteDirectory}${sep}`)) {
        throw new Error(`Путь страницы выходит за каталог сайта: ${pagePath}`);
    }

    return outputPath;
}

export default async function renderSite(site, pages, outputDirectory, assetBase) {
    if (!SLUG_PATTERN.test(site.slug)) {
        throw new Error(`Некорректный slug сайта: ${site.slug}`);
    }

    const siteDirectory = resolve(outputDirectory);

    if (!siteDirectory.startsWith(`${DIST_DIR}${sep}`)) {
        throw new Error(`Каталог сайта выходит за dist: ${site.slug}`);
    }

    const outputFiles = pages.map((page) => {
        const pagePayload = page.record ? serializePagePayload(page) : null;
        const markup = renderToString(
            <html lang="ru">
                <head>
                    <meta charSet="UTF-8" />
                    <meta name="viewport" content="width=device-width, initial-scale=1" />
                    <SeoHead meta={page.meta} />
                    <link rel="stylesheet" href={`${assetBase}/app.css`} />
                    <link rel="icon" href={`${assetBase}/favicon.svg`} type="image/svg+xml" />
                </head>
                <body>
                    <div id="root">
                        <SiteApp
                            pages={pageRegistry}
                            path={page.path}
                            initialPage={page.record ? page : undefined}
                            parts={parts}
                            partMetadata={partMetadata}
                            widgets={widgets}
                            theme={theme}
                            contacts={contacts}
                            footer={footer}
                            templates={templates}
                            catalog={catalog}
                            reviews={reviews}
                        />
                    </div>
                    {pagePayload && <script id="kroy-page-data" type="application/json" dangerouslySetInnerHTML={{ __html: pagePayload }} />}
                    <script type="module" src={`${assetBase}/app.js`} />
                </body>
            </html>
        );

        return {
            path: getOutputPath(siteDirectory, page.path),
            html: `<!DOCTYPE html>${markup}`,
        };
    });

    await mkdir(siteDirectory, { recursive: true });

    for (const entry of await readdir(siteDirectory)) {
        await rm(join(siteDirectory, entry), { recursive: true, force: true });
    }

    for (const outputFile of outputFiles) {
        await mkdir(dirname(outputFile.path), { recursive: true });
        await writeFile(outputFile.path, outputFile.html);
        console.log(`Страница создана: ${outputFile.path}`);
    }
}
