import { isIP } from 'node:net';

function normalizedIp(value) {
    if (typeof value !== 'string') return null;
    const ip = value.trim().replace(/^::ffff:/i, '');
    return isIP(ip) ? ip : null;
}

function isTrustedProxy(ip) {
    if (!ip) return false;
    if (ip === '::1' || ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
    if (isIP(ip) !== 4) return false;
    const [first, second] = ip.split('.').map(Number);
    return first === 127
        || first === 10
        || first === 192 && second === 168
        || first === 172 && second >= 16 && second <= 31;
}

export default function clientIp(c) {
    const remoteIp = normalizedIp(c.env?.incoming?.socket?.remoteAddress);
    if (isTrustedProxy(remoteIp)) {
        const realIp = normalizedIp(c.req.header('X-Real-IP'));
        if (realIp) return realIp;
    }
    return remoteIp ?? 'unknown';
}
