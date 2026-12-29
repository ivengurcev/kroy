export default function authLink(hostname, query) {
    const link = new URL(`https://${hostname}/auth/signin`);
    link.search = query;
    if (process.env.NODE_ENV === 'development' && hostname.endsWith('.localhost')) {
        const endpoint = new URL(process.env.KROY_DEV_ORIGIN || 'http://localhost:8080');
        if (endpoint.protocol === 'http:') link.protocol = 'http:';
        link.port = endpoint.port;
    }
    return link;
}

export const CUSTOMER_ACCESS_PATH = '/api/customer-orders/access';
export const CUSTOMER_CALLBACK_PATH = '/auth/callback/customer';

export function customerAccessLink(hostname, token) {
    const link = authLink(hostname, '');
    link.pathname = CUSTOMER_ACCESS_PATH;
    if (token) link.hash = new URLSearchParams({ token }).toString();
    return link;
}
