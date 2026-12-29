export function normalizeCheckoutEmail(value) {
    if (typeof value !== 'string') return null;
    const email = value.trim();
    const [local, domain, extra] = email.split('@');
    if (email.length > 254 || local.length > 64 || !domain || extra !== undefined) return null;
    return /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i.test(local)
        && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(domain)
        ? email : null;
}

export function normalizeCheckoutPhone(value) {
    if (typeof value !== 'string' || value.length > 32 || !/^\+?[\d ()-]+$/.test(value.trim())) return null;
    const phone = value.trim().replace(/[ ()-]/g, '');
    return /^\+?\d{7,15}$/.test(phone) ? phone : null;
}
