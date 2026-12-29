import getHostname from './getHostname.mjs';

export default function getRequestOrigin(c) {
    const hostname = getHostname(c);
    if (!hostname) return null;

    // The deployment proxy supplies the external scheme and preserves the Host port.
    const scheme = c.req.header('X-Forwarded-Proto') ?? new URL(c.req.url).protocol.slice(0, -1);
    if (scheme !== 'http' && scheme !== 'https') return null;
    const origin = new URL(`${scheme}://${c.req.header('Host')}`);
    origin.hostname = hostname;
    return origin;
}
