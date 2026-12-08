import { readFile } from 'node:fs/promises';
import { apiLog } from '../apiDiagnostics.mjs';
import { setRequestLogContext } from '../logger.mjs';
import { pool } from '../../db/client.mjs';
import { getMediaPath } from '../media/storage.mjs';
import getHostname from './getHostname.mjs';
import isUuid from './isUuid.mjs';
import { SVG_CONTENT_SECURITY_POLICY } from '../../shared/mediaPolicy.mjs';

function attachment(filename) {
    const fallback = filename.replace(/[^\x20-\x7e]|["%\\]/g, '_');
    const utf8Name = encodeURIComponent(filename).replace(/['()*]/g, (character) =>
        `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
    return `attachment; filename="${fallback}"; filename*=UTF-8''${utf8Name}`;
}

export default async function getMedia(c) {
    const mediaId = c.req.param('mediaId');

    if (!isUuid(mediaId)) return c.json({ error: 'Invalid UUID' }, 400);

    const hostname = getHostname(c);

    if (!hostname) return c.json({ error: 'Media not found' }, 404);

    try {
        const { rows } = await pool.query(
            `SELECT m.site_id, m.filename, m.mime_type, NULL AS original_name
             FROM media m
             JOIN domains d ON d.site_id = m.site_id
             WHERE m.id = $1
               AND d.hostname = $2
             UNION ALL
             SELECT m.site_id, m.filename, m.mime_type, m.original_name
             FROM document_media m
             JOIN domains d ON d.site_id = m.site_id
             WHERE m.id = $1
               AND d.hostname = $2`,
            [mediaId, hostname]
        );
        const media = rows[0];

        if (!media) return c.json({ error: 'Media not found' }, 404);
        setRequestLogContext({ siteId: media.site_id });

        const filePath = getMediaPath(media.site_id, media.filename);

        if (!filePath) throw new Error('Invalid stored media path');

        const bytes = await readFile(filePath);

        return c.body(bytes, 200, {
            'Cache-Control': 'public, max-age=31536000, immutable',
            'Content-Length': String(bytes.length),
            'Content-Type': media.mime_type,
            'X-Content-Type-Options': 'nosniff',
            ...(media.original_name ? { 'Content-Disposition': attachment(media.original_name) } : {}),
            ...(media.mime_type === 'image/svg+xml' ? { 'Content-Security-Policy': SVG_CONTENT_SECURITY_POLICY } : {}),
        });
    } catch (error) {
        apiLog.error({ err: error }, 'Failed to get media');
        return c.json({ error: 'Internal server error' }, 500);
    }
}
