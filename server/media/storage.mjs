import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import isUuid from '../api/isUuid.mjs';
import { DOCUMENT_TYPES, MAX_DOCUMENT_SIZE } from '../../shared/documentMedia.mjs';

export const MAX_MEDIA_SIZE = 10 * 1024 * 1024;
export const MAX_UPLOAD_SIZE = 50 * 1024 * 1024;
export const MAX_MEDIA_PIXELS = 40_000_000;
export const DEFAULT_MEDIA_WIDTH = 1600;
export const MAX_MEDIA_WIDTH = 4096;
export const MEDIA_ROOT = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    'data',
    'media'
);

const MEDIA_FILENAME_PATTERN = /^([0-9a-f-]{36})\.(jpg|png|webp|svg|pdf|doc|docx)$/i;
const formats = [
    {
        extension: 'jpg',
        mimeType: 'image/jpeg',
        matches: (bytes) => bytes.length >= 3
            && bytes[0] === 0xff
            && bytes[1] === 0xd8
            && bytes[2] === 0xff,
    },
    {
        extension: 'png',
        mimeType: 'image/png',
        matches: (bytes) => bytes.length >= 8
            && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    },
    {
        extension: 'webp',
        mimeType: 'image/webp',
        matches: (bytes) => bytes.length >= 12
            && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
            && bytes.subarray(8, 12).toString('ascii') === 'WEBP',
    },
];

export function detectImageFormat(bytes) {
    return formats.find(({ matches }) => matches(bytes)) ?? null;
}

export function getMediaPath(siteId, filename) {
    const match = MEDIA_FILENAME_PATTERN.exec(filename);

    if (!isUuid(siteId) || !match || !isUuid(match[1])) return null;

    return resolve(MEDIA_ROOT, siteId, filename);
}

export async function storeMedia(client, siteId, output) {
    const { bytes, format, originalName } = output;
    const mimeType = originalName ? DOCUMENT_TYPES[format] : { webp: 'image/webp', svg: 'image/svg+xml' }[format];
    const maxSize = originalName ? MAX_DOCUMENT_SIZE : MAX_MEDIA_SIZE;
    if (typeof mimeType !== 'string' || !Buffer.isBuffer(bytes) || bytes.length <= 0 || bytes.length > maxSize) {
        throw new Error('Invalid processed media');
    }
    const id = randomUUID();
    const filename = `${id}.${format}`;
    const filePath = getMediaPath(siteId, filename);

    if (!filePath) throw new Error('Invalid generated media path');

    try {
        await mkdir(dirname(filePath), { recursive: true });
        await writeFile(filePath, bytes, { flag: 'wx' });
        const values = [id, siteId, filename, mimeType, bytes.length];
        if (originalName) {
            await client.query(
                `INSERT INTO document_media (id, site_id, filename, mime_type, size, original_name)
                 VALUES ($1, $2, $3, $4, $5, $6)`, [...values, originalName],
            );
        } else {
            await client.query(
                `INSERT INTO media (id, site_id, filename, mime_type, size)
                 VALUES ($1, $2, $3, $4, $5)`, values,
            );
        }
    } catch (error) {
        await rm(filePath, { force: true }).catch(() => {});
        throw error;
    }

    return { id, url: `/api/media/${id}`, filePath, mimeType };
}
