import { parseArgs } from 'node:util';
import { pool } from '../db/client.mjs';
import isUuid from '../server/api/isUuid.mjs';
import { startPayment } from '../server/payments/checkout.mjs';
import { normalizeCheckoutEmail, normalizeCheckoutPhone } from '../shared/checkoutContacts.mjs';
import PaymentError from '../server/payments/paymentError.mjs';
import { getSiteSeoContext } from '../shared/seo.mjs';

const usage = 'Usage: bun scripts/prodamusPf2Experiment.mjs <site-slug> <product-uuid> [--phone PHONE] [--email EMAIL] [--return-origin HTTPS_ORIGIN]';

function parseReturnOrigin(value) {
    try {
        if (/^https:\/\/[^/?#\\@\s]+\/?$/i.test(value)) return new URL(value).origin;
    } catch { /* Invalid host or port. */ }
    throw new PaymentError('--return-origin must be an HTTPS origin without credentials, path, query, or fragment.');
}

try {
    let args;
    try {
        args = parseArgs({
            allowPositionals: true,
            options: {
                phone: { type: 'string' },
                email: { type: 'string' },
                'return-origin': { type: 'string' },
                'payment-method': { type: 'string' },
                help: { type: 'boolean' },
            },
        });
    } catch {
        throw new PaymentError(usage);
    }

    const { values, positionals: [slug, productId, ...extra] } = args;
    if (values.help) {
        console.log(`${usage}\nPF2 does not document --payment-method; choose it on the hosted payment form.`);
    } else {
        if (values['payment-method'] !== undefined) {
            throw new PaymentError('PF2 does not document --payment-method; choose it on the hosted payment form.');
        }
        if (!slug || !isUuid(productId) || extra.length) throw new PaymentError(usage);
        const customerPhone = normalizeCheckoutPhone(values.phone);
        const customerEmail = normalizeCheckoutEmail(values.email);
        if ((values.phone !== undefined && !customerPhone) || (values.email !== undefined && !customerEmail)) {
            throw new PaymentError('Provide a valid phone or email, or omit the option.');
        }
        const returnOrigin = values['return-origin'];
        let origin = returnOrigin === undefined ? undefined : parseReturnOrigin(returnOrigin);

        const { rows: [site] } = await pool.query(`SELECT s.id, s.seo, ARRAY(
            SELECT hostname FROM domains WHERE site_id = s.id ORDER BY hostname
        ) AS domains FROM sites s WHERE s.slug = $1`, [slug]);
        if (!site) throw new PaymentError('Site slug not found.');
        if (origin === undefined) {
            try { ({ origin } = getSiteSeoContext(site, site.domains)); }
            catch { throw new PaymentError('The site needs a configured public return domain or --return-origin.'); }
        }

        const url = await startPayment(site.id, productId, origin, { requirePf2: true, customerPhone, customerEmail });
        console.log(url);
    }
} catch (error) {
    console.error(error instanceof PaymentError ? error.message : 'Could not generate the PF2 payment link.');
    process.exitCode = 1;
} finally {
    await pool.end();
}
