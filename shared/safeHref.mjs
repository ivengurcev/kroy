export function normalizeHref(value, { allowContactLinks = false } = {}) {
    if (typeof value !== 'string' || !value || /[\u0000-\u0020\u007f\\]/.test(value) || value.startsWith('//')) return '';
    const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(value);
    const contactLink = allowContactLinks && /^(?:mailto|tel):/i.test(value);
    if (hasScheme && !/^https?:\/\//i.test(value) && !contactLink) return '';
    try {
        const url = new URL(value, 'https://cta.invalid/');
        if (contactLink) return url.pathname ? value : '';
        return ['http:', 'https:'].includes(url.protocol) ? value : '';
    } catch {
        return '';
    }
}
