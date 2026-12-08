const REDACTED = '[redacted]';

const errorCodes = new Set([
    '400', '401', '403', '404', '409', '422', '429', '500', '502', '503', '504',
    'bad_request', 'invalid_request', 'validation_error', 'validation_failed',
    'invalid_signature', 'signature_invalid', 'missing_signature', 'signature_required',
    'invalid_parameter', 'missing_parameter', 'required', 'invalid', 'invalid_type', 'invalid_format',
]);

const validationFields = new Set([
    'do', 'sys', 'currency', 'products', 'products[].name', 'products[].price',
    'products[].quantity', 'products[].sku', 'products[].type',
    'signature', 'order_id', 'urlreturn', 'urlsuccess', 'payments_limit',
    'demo_mode', 'customer_email', 'customer_phone',
]);

// Keep only known phrases. Even a message or code can contain arbitrary echoed data.
const errorMessages = [
    [/^(?:invalid signature|incorrect signature|wrong signature|signature (?:is )?(?:invalid|incorrect)|signature verification failed|неверная подпись|некорректная подпись|ошибка проверки подписи)/iu, 'Invalid signature'],
    [/^(?:missing signature|signature (?:is )?required|signature not found(?: in request)?|подпись отсутствует|подпись не найдена)/iu, 'Missing signature'],
    [/^(?:validation (?:failed|error)|ошибка валидации)/iu, 'Validation failed'],
    [/^(?:bad request|invalid request|некорректный запрос)/iu, 'Invalid request'],
    [/^(?:missing required parameters?|missing parameter|required field|is required|required|обязательное поле)/iu, 'Required field'],
    [/^(?:invalid (?:parameter|value|format|type)|is invalid|invalid|недопустимое значение)/iu, 'Invalid value'],
    [/^must be (?:a (?:number|string)|an integer|numeric)/iu, 'Incorrect type'],
    [/^must be (?:positive|a positive number|greater than(?: or equal to)?)/iu, 'Value out of range'],
];

function safeCode(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return undefined;
    const code = String(value).trim().toLowerCase();
    return errorCodes.has(code) ? code : REDACTED;
}

function safeField(value) {
    if (typeof value !== 'string') return undefined;
    const field = value.trim().toLowerCase()
        .replace(/^products(?:\[\d+\]|\.\d+)(?:\[([a-z]+)\]|\.([a-z]+))$/, (_, bracket, dot) => `products[].${bracket ?? dot}`);
    return validationFields.has(field) ? field : REDACTED;
}

function safeMessage(value, fieldLabel) {
    if (typeof value !== 'string' || !value.trim()) return undefined;
    let text = value.trim().replace(/^error:\s*/i, '');
    if (fieldLabel) {
        const label = text.toLowerCase().startsWith('the ') ? text.slice(4) : text;
        if (label.toLowerCase().startsWith(`${fieldLabel} `)) {
            text = label.slice(fieldLabel.length).trimStart().replace(/^field\s+/i, '');
        }
    }
    for (const [pattern, message] of errorMessages) {
        const match = pattern.exec(text);
        if (match && /^(?:$|[.:;=,(\s-])/u.test(text.slice(match[0].length))) return message;
    }
    return REDACTED;
}

function validationDetails(container) {
    if (typeof container === 'string') return [{ message: safeMessage(container) ?? REDACTED }];
    if (!container || typeof container !== 'object') return [];
    const isEntry = Object.hasOwn(container, 'field') || Object.hasOwn(container, 'parameter') || Object.hasOwn(container, 'path');
    let entries;
    if (Array.isArray(container) || isEntry) {
        const items = Array.isArray(container) ? container : [container];
        entries = items.slice(0, 8).map((entry) => [entry?.field ?? entry?.parameter ?? entry?.path, entry]);
    } else {
        entries = Object.entries(container).slice(0, 8);
    }

    return entries.map(([fieldName, entry]) => {
        const field = safeField(fieldName);
        const fieldLabel = field && field !== REDACTED ? fieldName.trim().toLowerCase() : undefined;
        const messages = Array.isArray(entry) ? entry : [entry];
        const message = messages.slice(0, 4)
            .map((item) => safeMessage(item?.message ?? item, fieldLabel))
            .find((item) => item && item !== REDACTED);
        return { field, code: safeCode(entry?.code), message: message ?? REDACTED };
    });
}

export function describeRejectionJson(body) {
    let json;
    try { json = JSON.parse(body.toString('utf8')); }
    catch { return {}; }

    const error = json?.error;
    const messages = [json?.message, error?.message, error, json]
        .map((value) => safeMessage(value));
    const message = messages.find((value) => value && value !== REDACTED)
        ?? messages.find(Boolean);
    const errorCode = safeCode(error);
    const code = safeCode(json?.code ?? json?.error_code ?? json?.errorCode ?? error?.code)
        ?? (errorCode === REDACTED ? undefined : errorCode);
    const details = [
        json?.errors, json?.details ?? json?.detail, json?.validation,
        error?.errors, error?.details, error?.validation, Array.isArray(json) ? json : undefined,
    ]
        .flatMap(validationDetails).slice(0, 8);

    return { code, message, validation: details.length ? details : undefined };
}
