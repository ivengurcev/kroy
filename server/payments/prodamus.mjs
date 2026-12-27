import { createHmac, timingSafeEqual } from 'node:crypto';
import { normalizePayformDomain, validatePaymentLink } from './prodamusDomain.mjs';
import PaymentError from './paymentError.mjs';
import { logger, sanitizeLogData } from '../logger.mjs';

const log = logger.child({ module: 'payments', provider: 'prodamus' });
const RESPONSE_LIMIT = 4096;
const START_ERROR_MESSAGE = 'Не удалось начать оплату. Попробуйте позже.';

function canonicalValues(value) {
    if (Array.isArray(value)) return value.map(canonicalValues);
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalValues(value[key])]));
    }
    // Match strval() in the official HMAC helper, including for JSON callbacks.
    if (value == null || value === false) return '';
    if (value === true) return '1';
    return String(value);
}

export function signProdamusRequest(data, secretKey) {
    const canonical = JSON.stringify(canonicalValues(data)).replaceAll('/', '\\/');
    return createHmac('sha256', secretKey).update(canonical, 'utf8').digest('hex');
}

async function readResponseBody(body) {
    if (!body) return Buffer.alloc(0);
    const reader = body.getReader();
    const chunks = [];
    let length = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.length;
            if (length > RESPONSE_LIMIT) return null;
            chunks.push(value);
        }
        return Buffer.concat(chunks, length);
    } finally {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}

function isTimeout(error) {
    return ['TimeoutError', 'AbortError'].includes(error?.name);
}

async function describeRejection(response, secretKey, signature, returnUrl) {
    let body;
    try {
        body = await readResponseBody(response.body);
    } catch (error) {
        return { bodyState: isTimeout(error) ? 'read_timeout' : 'read_failed' };
    }
    if (!body) return { bodyState: 'over_limit', limitBytes: RESPONSE_LIMIT };
    const mediaType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    const format = ['application/json', 'text/html', 'text/plain'].includes(mediaType) ? mediaType : 'unknown';
    const details = { bodyState: body.length ? 'present' : 'empty', bodyBytes: body.length, format };
    if (!body.length) return details;

    let diagnostic;
    try { diagnostic = JSON.parse(body.toString('utf8')); }
    catch {
        // JSON.parse can include an excerpt of the provider body in its exception message.
        return { ...details, jsonParseFailed: true };
    }

    let orderToken;
    if (returnUrl) {
        try { orderToken = new URL(returnUrl).searchParams.get('oysite_order'); }
        catch { /* The return URL is part of the existing request, not a diagnostics prerequisite. */ }
    }
    const secrets = [secretKey, signature, signature.toUpperCase(), orderToken].filter(Boolean)
        .flatMap((value) => [value, encodeURIComponent(value.toWellFormed())]);
    return { ...details, providerDiagnostics: sanitizeLogData(diagnostic, { secrets, personalData: true }) };
}

export async function createProdamusPaymentLink(product, settings, sys, order = null, { customerPhone, customerEmail } = {}) {
    const pf2 = settings.pf2 === true;
    const context = { operation: 'createProdamusPaymentLink', siteId: order?.siteId, orderId: order?.id,
        ...(pf2 ? { protocol: 'pf2' } : {}) };
    if (typeof settings.secretKey !== 'string' || !settings.secretKey.trim() || (pf2 && settings.testMode)) {
        throw new PaymentError('Оплата временно недоступна.', 503);
    }
    let domain;
    try { domain = normalizePayformDomain(settings.payformDomain); }
    catch { throw new PaymentError('Оплата временно недоступна.', 503); }
    const contacts = {
        ...(pf2 && customerPhone ? { customer_phone: customerPhone } : {}),
        ...(pf2 && customerEmail ? { customer_email: customerEmail } : {}),
    };
    const contactValues = Object.values(contacts);
    const data = {
        do: 'link', ...(sys?.trim() ? { sys: sys.trim() } : {}), currency: 'rub',
        products: [{ name: product.name, price: product.price, quantity: 1, ...(!pf2 ? { sku: product.id, type: product.type } : {}) }],
        ...(order ? { order_id: order.id, urlReturn: order.returnUrl, urlSuccess: order.returnUrl,
            ...(!pf2 ? { payments_limit: 1 } : {}) } : {}),
        ...(settings.testMode ? { demo_mode: 1, _param_oysite_test: 1 } : {}),
        ...contacts,
    };
    const signature = signProdamusRequest(data, settings.secretKey);
    const params = new URLSearchParams(Object.entries(data).filter(([key]) => key !== 'products'));
    for (const [key, value] of Object.entries(data.products[0])) params.set(`products[0][${key}]`, String(value));
    params.set('signature', signature);
    const endpoint = `https://${domain}/`;
    let response;
    let stage = 'request';
    try {
        response = await fetch(pf2 ? `${endpoint}?${params}` : endpoint, {
            method: pf2 ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
            ...(!pf2 ? { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params.toString() } : {}),
        });
        if (response.ok) {
            stage = 'response_body';
            const responseBody = await readResponseBody(response.body);
            stage = 'payment_url_validation';
            if (!responseBody) throw new Error('Payment response too large');
            const link = validatePaymentLink(responseBody.toString('utf8').trim(), domain, { pf2 });
            const decodedLink = decodeURIComponent(link);
            const lowerLink = decodedLink.toLowerCase();
            if (decodedLink.includes(settings.secretKey) || lowerLink.includes(signature)
                || contactValues.some((value) => lowerLink.includes(value.toLowerCase()))) throw new Error('Invalid payment response');
            log.info({ ...context, providerStatus: response.status }, 'Prodamus payment link created');
            return link;
        }
    } catch (error) {
        const timeout = isTimeout(error);
        const reason = timeout ? 'timeout' : stage === 'payment_url_validation' ? 'invalid_payment_url' : 'network_failure';
        // Fetch and URL parsing errors can embed the signed request or provider URL.
        log.error({ ...context, reason, stage, providerStatus: response?.status }, 'Prodamus payment link failed');
        throw new PaymentError(START_ERROR_MESSAGE, timeout ? 504 : 502);
    }

    let details = {};
    if (contactValues.length) {
        // PF2 can echo the signed request, including contacts, in its error body.
        await response.body?.cancel().catch(() => {});
    } else {
        details = await describeRejection(response, settings.secretKey, signature, order?.returnUrl);
    }
    log.error({ ...context, reason: 'provider_rejection', providerStatus: response.status, ...details }, 'Prodamus payment link failed');
    throw new PaymentError(START_ERROR_MESSAGE, 502);
}

export function verifyProdamusSignature(data, secretKey, signature) {
    if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature) || !secretKey) return false;
    return timingSafeEqual(Buffer.from(signProdamusRequest(data, secretKey), 'hex'), Buffer.from(signature, 'hex'));
}

// Reconstruct PHP-style nested arrays before verifying Sign; never mix URL query parameters into the payload.
export function parseProdamusForm(body) {
    const root = Object.create(null);
    for (const [key, value] of new URLSearchParams(body)) {
        if (!/^[a-zA-Z0-9_]+(?:\[[a-zA-Z0-9_]+\])*$/.test(key)) throw new PaymentError('Некорректное уведомление.', 400);
        const parts = key.match(/[a-zA-Z0-9_]+/g);
        if (parts.length > 8 || parts.some((part) => ['__proto__', 'constructor', 'prototype'].includes(part))) throw new PaymentError('Некорректное уведомление.', 400);
        let target = root;
        parts.forEach((part, index) => {
            if (index === parts.length - 1) {
                if (Object.hasOwn(target, part)) throw new PaymentError('Повторное поле уведомления.', 400);
                target[part] = value;
            } else {
                if (Object.hasOwn(target, part) && typeof target[part] !== 'object') throw new PaymentError('Некорректное уведомление.', 400);
                target = target[part] ??= Object.create(null);
            }
        });
    }
    function arrays(value) {
        if (!value || typeof value !== 'object') return value;
        const keys = Object.keys(value);
        if (keys.length && keys.every((key, index) => key === String(index))) return keys.map((key) => arrays(value[key]));
        return Object.fromEntries(keys.map((key) => [key, arrays(value[key])]));
    }
    return arrays(root);
}
