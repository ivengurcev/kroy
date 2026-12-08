import { rm } from 'node:fs/promises';
import { apiLog } from '../apiDiagnostics.mjs';
import { setRequestLogContext } from '../logger.mjs';
import { pool } from '../../db/client.mjs';
import { MAX_DOCUMENT_SIZE } from '../../shared/documentMedia.mjs';
import { processDocument } from '../media/processDocument.mjs';
import processImage from '../media/processImage.mjs';
import {
    MAX_UPLOAD_SIZE,
    storeMedia,
} from '../media/storage.mjs';
import getHostname from './getHostname.mjs';

const MAX_MULTIPART_SIZE = MAX_UPLOAD_SIZE + 1024 * 1024;
const MAX_DOCUMENT_MULTIPART_SIZE = MAX_DOCUMENT_SIZE + 1024 * 1024;

function readDocumentForm(request, contentType) {
    let size = 0;
    const body = request.body.pipeThrough(new TransformStream({
        transform(chunk, controller) {
            size += chunk.byteLength;
            if (size > MAX_DOCUMENT_MULTIPART_SIZE) throw new Error('Document request too large');
            controller.enqueue(chunk);
        },
    }));
    return new Response(body, { headers: { 'Content-Type': contentType } }).formData();
}

export default async function postMedia(c) {
    const contentType = c.req.header('Content-Type') ?? '';
    const contentLength = Number(c.req.header('Content-Length'));
    const document = c.req.header('X-Media-Kind') === 'document';
    const multipartLimit = document ? MAX_DOCUMENT_MULTIPART_SIZE : MAX_MULTIPART_SIZE;
    const invalidUpload = () => c.json({
        error: document ? 'Выберите файл DOCX, DOC или PDF размером до 10 МБ' : 'Invalid image',
    }, 400);

    if (
        !contentType.toLowerCase().startsWith('multipart/form-data;')
        || (Number.isFinite(contentLength) && contentLength > multipartLimit)
    ) {
        return invalidUpload();
    }

    let form;
    let file;

    try {
        form = await (document ? readDocumentForm(c.req.raw, contentType) : c.req.raw.formData());
        file = form.get('file');
    } catch {
        return invalidUpload();
    }

    if (
        !file
        || typeof file.arrayBuffer !== 'function'
        || !Number.isInteger(file.size)
        || file.size <= 0
        || file.size > (document ? MAX_DOCUMENT_SIZE : MAX_UPLOAD_SIZE)
    ) {
        return invalidUpload();
    }

    let output;

    try {
        const bytes = Buffer.from(await file.arrayBuffer());
        output = document ? processDocument(bytes, file.name) : await processImage(bytes, { maxWidth: form.get('maxWidth') });
    } catch {
        return invalidUpload();
    }
    if (!output) return invalidUpload();

    const hostname = getHostname(c);

    if (!hostname) return c.json({ error: 'Site not found' }, 404);

    let client;
    let filePath;
    let keepFile = false;

    try {
        client = await pool.connect();
        await client.query('BEGIN');

        const { rows: sites } = await client.query(
            `SELECT s.id
             FROM sites s
             JOIN domains d ON d.site_id = s.id
             WHERE d.hostname = $1`,
            [hostname]
        );

        if (sites.length === 0) {
            await client.query('ROLLBACK');
            return c.json({ error: 'Site not found' }, 404);
        }

        const siteId = sites[0].id;
        setRequestLogContext({ siteId });
        const media = await storeMedia(client, siteId, output);
        filePath = media.filePath;

        await client.query('COMMIT');
        keepFile = true;

        return c.json({
            id: media.id, url: media.url, mimeType: media.mimeType,
            ...(document ? { name: output.originalName } : {}),
        }, 201);
    } catch (error) {
        await client?.query('ROLLBACK').catch(() => {});
        apiLog.error({ err: error }, 'Failed to upload media');
        return c.json({ error: 'Internal server error' }, 500);
    } finally {
        if (filePath && !keepFile) {
            await rm(filePath, { force: true }).catch((error) => {
                apiLog.error({ err: error }, 'Failed to remove incomplete media');
            });
        }
        client?.release();
    }
}
