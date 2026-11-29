const compoundSignature = Buffer.from('d0cf11e0a1b11ae1', 'hex');
const wordStream = Buffer.from('WordDocument\0', 'utf16le');

function isWordDocument(bytes) {
    if (!bytes.subarray(0, 8).equals(compoundSignature) || bytes.length < 512) return false;

    // Compound File directory entries are 128-byte aligned; Word has a WordDocument stream.
    for (let offset = 512; offset + 128 <= bytes.length; offset += 128) {
        if (bytes[offset + 66] === 2 && bytes.readUInt16LE(offset + 64) === wordStream.length
            && bytes.subarray(offset, offset + wordStream.length).equals(wordStream)) return true;
    }
    return false;
}

function isDocx(bytes) {
    if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) return false;

    const required = new Set(['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
    // Read the ZIP directory only, without extracting or inflating any entries.
    for (let end = bytes.length - 22; end >= Math.max(0, bytes.length - 22 - 65535); end -= 1) {
        if (bytes.readUInt32LE(end) !== 0x06054b50 || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length) continue;
        const start = bytes.readUInt32LE(end + 16);
        const entries = bytes.readUInt16LE(end + 10);
        if (bytes.readUInt32LE(end + 4) !== 0 || entries !== bytes.readUInt16LE(end + 8)
            || start + bytes.readUInt32LE(end + 12) !== end) return false;

        let offset = start;
        for (let index = 0; index < entries; index += 1) {
            if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014b50) return false;
            const nameStart = offset + 46;
            const nameEnd = nameStart + bytes.readUInt16LE(offset + 28);
            offset = nameEnd + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
            if (offset > end) return false;
            required.delete(bytes.toString('utf8', nameStart, nameEnd));
        }
        return offset === end && required.size === 0;
    }
    return false;
}

export function processDocument(bytes, originalName) {
    if (typeof originalName !== 'string' || !originalName.isWellFormed()
        || /[\u0000-\u001f\u007f/\\]/.test(originalName) || Buffer.byteLength(originalName) > 255) return null;

    const format = /\.([a-z]+)$/i.exec(originalName)?.[1].toLowerCase();
    const valid = format === 'pdf'
        ? /^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(bytes.toString('latin1', 0, 10))
            && /%%EOF\s*$/.test(bytes.toString('latin1', Math.max(0, bytes.length - 1024)))
        : format === 'doc' ? isWordDocument(bytes) : format === 'docx' && isDocx(bytes);
    return valid ? { bytes, format, originalName } : null;
}
