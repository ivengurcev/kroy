export function isLocalSiteHostname(hostname) {
    return Boolean(hostname?.endsWith('.localhost'));
}

export default function authLink(hostname, query) {
    const link = new URL(`https://${hostname}/auth/signin`);
    link.search = query;
    if (process.env.NODE_ENV === 'development' && isLocalSiteHostname(hostname)) {
        const endpoint = new URL(process.env.KROY_DEV_ORIGIN || 'http://localhost:8080');
        if (endpoint.protocol === 'http:') link.protocol = 'http:';
        link.port = endpoint.port;
    }
    return link;
}

export const CUSTOMER_ACCESS_PATH = '/api/customer-orders/access';
export const CUSTOMER_CALLBACK_PATH = '/auth/callback/customer';

export function isCustomerAccessOrigin(origin) {
    return origin?.protocol === 'https:'
        || (origin?.protocol === 'http:' && process.env.NODE_ENV === 'development'
            && isLocalSiteHostname(origin.hostname));
}

export function customerAccessLink(hostname, token, checkoutOrigin) {
    const origin = isLocalSiteHostname(hostname) && checkoutOrigin?.hostname === hostname
        ? checkoutOrigin
        : authLink(hostname, '');
    if (!isCustomerAccessOrigin(origin)) return null;
    const link = new URL(CUSTOMER_ACCESS_PATH, origin.origin);
    if (token) link.hash = new URLSearchParams({ token }).toString();
    return link;
}
