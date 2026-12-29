import { AsyncLocalStorage } from 'node:async_hooks';
import { format as formatMessage } from 'node:util';
import pino from 'pino';
import pretty from 'pino-pretty';

const requestContext = new AsyncLocalStorage();
const REDACTED = '[redacted]';
const sensitiveField = /authorization|cookie|credentials?|password|passphrase|secret|signature|token|apikey|accesskey|privatekey|^(?:auth|authkey|pass|sign|user|username|databaseurl|connectionstring|dsn|smtpkeyid|headers|rawheaders|request|response|req|res|body|payload|query|searchparams|paymentlink|paymenturl|returnurl|urlreturn|urlsuccess|email|customeremail|customerphone|session|sessionid)$/;
const labeledSecret = /\b(?:authorization|proxy[-_ ]?authorization|(?:set[-_ ]?)?cookie)["']?\s*[:=][^\r\n]*/gi;
const secretAssignment = /(["']?\b[\w-]*(?:password|passphrase|secret|credentials?|token|signature|api[-_]?key|oysite_order|connection_?string|database_?url)[\w-]*["']?\s*[:=]\s*)(?:\[redacted\]|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;}\]]+)/gi;
const personalField = /^(?:(?:customer|buyer|payer|client|recipient|cardholder)(?:name|fullname|firstname|lastname|middlename|surname|patronymic|phone|mobile|email|address|extra|data|info)?|name|fullname|firstname|lastname|middlename|surname|patronymic|fio|phone(?:number)?|mobile|email(?:address)?|address|billingaddress|shippingaddress|passport(?:number)?|birthdate|dateofbirth|card(?:number|holder)?|cvv|cvc|inn|taxid)$/;
const labeledPersonalData = /((?:\b(?:(?:full[ _-]?|first[ _-]?|last[ _-]?)?name|surname|(?:customer|buyer|payer|client|recipient)[ _-]?(?:name|address|phone|email)|phone|email|address|passport|birth[ _-]?date|date[ _-]?of[ _-]?birth|cvv|cvc)\b|ФИО|адрес|паспорт|дата рождения|телефон)["']?\s*[:=]\s*)(?:\[redacted\]|"[^"\r\n]*"|'[^'\r\n]*'|[^;\r\n}\]]+)/giu;

export function withRequestLogContext(context, callback) {
    return requestContext.run(context, callback);
}

export function setRequestLogContext(fields) {
    const context = requestContext.getStore();
    if (context) Object.assign(context, fields);
}

function fieldName(field) {
    return field.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function sanitizeLogData(data, { secrets = [], personalData = false } = {}) {
    const privateValues = new Set(secrets.filter(Boolean));
    if (personalData) {
        // A provider can repeat a contact value from a structured field inside its message.
        function collect(value, personal = false, depth = 0) {
            if (depth >= 16) return;
            if (value && typeof value === 'object') {
                for (const [field, item] of Object.entries(value)) {
                    collect(item, personal || personalField.test(fieldName(field)), depth + 1);
                }
            } else if (personal && typeof value === 'string' && value.trim().length >= 3) {
                privateValues.add(value.trim());
            }
        }
        collect(data);
    }

    const literals = [...privateValues].sort((a, b) => b.length - a.length);

    function redactText(text) {
        const redacted = literals.reduce((value, secret) => value.replaceAll(secret, REDACTED), text)
            .replace(labeledSecret, REDACTED)
            .replace(secretAssignment, `$1${REDACTED}`)
            .replace(/\b(?:Bearer|Basic)\s+[^\s,;]+/gi, REDACTED)
            .replace(/\b(?!file:)[a-z][a-z\d+.-]*(?::\/\/|%3a%2f%2f)[^\s<>"'`]+/gi, REDACTED)
            .replace(/\/api\/payments\/orders\/(?!:token\b)[^/\s?#"'`]+/gi, `/api/payments/orders/${REDACTED}`)
            .replace(/\b[a-f\d]{64}\b/gi, REDACTED)
            .replace(/(?<![\w-])[A-Za-z\d_-]{43}(?![\w-])/g, REDACTED)
            .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, REDACTED);
        if (!personalData) return redacted;
        return redacted.replace(labeledPersonalData, `$1${REDACTED}`)
            .replace(/(?:\/\/)?\b(?:[\w-]+\.)?payform\.ru\/[^\s<>"'`]+/gi, REDACTED)
            .replace(/[\p{L}\d.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/gu, REDACTED)
            .replace(/(?<![\w\d])\+?\d(?:[ ().-]*\d){9,18}(?!\d)/g, REDACTED);
    }

    function sanitize(value, ancestors = new Set(), depth = 0) {
        if (typeof value === 'string') return redactText(value);
        if (!value || typeof value !== 'object') return value;
        if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return REDACTED;
        if (ancestors.has(value)) return '[circular]';
        if (depth >= 16) return REDACTED;
        const next = new Set(ancestors).add(value);
        if (Array.isArray(value)) return value.map((item) => sanitize(item, next, depth + 1));
        if (value instanceof Error) {
            return sanitize({
                type: value.name === 'Error' ? value.constructor?.name ?? value.name : value.name,
                message: value.message, stack: value.stack,
                code: value.code, cause: value.cause,
                errors: value instanceof AggregateError ? value.errors : undefined,
            }, next, depth + 1);
        }
        return Object.fromEntries(Object.entries(value).map(([field, item]) => {
            const name = fieldName(field);
            return [
                redactText(field),
                sensitiveField.test(name) || (personalData && personalField.test(name))
                    ? REDACTED : sanitize(item, next, depth + 1),
            ];
        }));
    }

    return sanitize(data);
}

export function createLogger({
    level = process.env.LOG_LEVEL,
    development = process.env.NODE_ENV === 'development',
    stdout = process.stdout,
    stderr = process.stderr,
} = {}) {
    let databasePassword;
    try { databasePassword = decodeURIComponent(new URL(process.env.DATABASE_URL).password); }
    catch { /* The database can be configured without a connection URL. */ }
    const secrets = [
        process.env.AUTH_SECRET, process.env.PAYMENT_ENCRYPTION_KEY,
        process.env.CUSTOMER_LINK_ENCRYPTION_KEY,
        process.env.SMTP_KEY_ID, process.env.SMTP_KEY_SECRET, process.env.PGPASSWORD, databasePassword,
    ];
    const sanitize = (value) => sanitizeLogData(value, { secrets });

    // Pino serializes child bindings separately from the per-record formatters.
    function protectBindings(instance) {
        const { child, setBindings } = instance;
        instance.child = function (bindings, options) {
            return child.call(this, sanitize(bindings), options);
        };
        instance.setBindings = function (bindings) {
            return setBindings.call(this, sanitize(bindings));
        };
    }

    function safeMessage(message, args) {
        return sanitize(formatMessage(message, ...args.map((value) => sanitize(value))));
    }

    const format = development ? pretty.prettyFactory({ colorize: Boolean(stdout.isTTY) }) : null;
    const stream = (destination) => ({
        write(line) { destination.write(format ? format(line) : line); },
    });
    const log = pino({
        level: Object.hasOwn(pino.levels.values, level) || level === 'silent' ? level : 'info',
        mixin: () => sanitize({ ...requestContext.getStore() }),
        serializers: { err: (value) => value },
        onChild: protectBindings,
        hooks: {
            logMethod(args, method) {
                const [first, ...rest] = args;
                const record = first instanceof Error ? { err: first } : first;
                // Format first so redaction also sees secrets assembled from printf arguments.
                if (typeof record === 'string') return method.call(this, safeMessage(record, rest));
                const [message, ...values] = rest;
                return method.call(this, sanitize(record),
                    typeof message === 'string' ? safeMessage(message, values) : undefined);
            },
        },
    }, pino.multistream([
        { level: 'trace', stream: stream(stdout) },
        { level: 'error', stream: stream(stderr) },
    ], { dedupe: true }));
    protectBindings(log);
    return log;
}

export const logger = createLogger();
