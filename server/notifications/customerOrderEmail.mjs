import { getThemeTokens } from '../../site/themes/themeRegistry.mjs';

const number = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (value) => String(value).replace(/[&<>"']/g, (character) => htmlEntities[character]);
const color = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;

export default function customerOrderEmail(order, to, accessUrl) {
    const siteName = order.site_name.replace(/[\r\n]+/g, ' ');
    const title = 'Оплата получена';
    const orderLabel = `Заказ № ${order.order_number}`;
    const testLabel = order.is_test ? 'Тестовый заказ' : '';
    const money = (value) => `${number.format(value)} ${order.currency}`;
    const total = money(order.items_total);
    const items = order.items.map((item) => ({
        name: item.quantity > 1 ? `${item.name} × ${item.quantity}` : item.name,
        price: money(Number(item.unitPrice) * item.quantity),
    }));
    const instruction = 'Сохраните это письмо, чтобы открывать свои заказы.';
    const receipt = 'Это уведомление об оплате, а не фискальный чек.';
    const tokens = getThemeTokens(order.theme_id, order.theme_mode, order.theme_overrides);
    const background = color(tokens['--site-color-bg'], '#ffffff');
    const ink = color(tokens['--site-color-text'], '#202020');
    const accent = color(tokens['--site-color-accent'], '#255c45');
    return {
        to,
        subject: `${testLabel ? '[Тест] ' : ''}${title} — ${orderLabel} — ${siteName}`,
        text: [siteName, '', title, orderLabel, ...(testLabel ? [testLabel] : []), '',
            ...items.map(({ name, price }) => `${name} — ${price}`),
            `Итого: ${total}`, '', `Мои заказы: ${accessUrl}`, '', instruction, receipt].join('\n'),
        html: `<!doctype html><html lang="ru"><body style="margin:0;background:${background};color:${ink};font:16px/1.5 Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;padding:24px">
<p>${escape(siteName)}</p>
<h1 style="font-size:24px;margin:24px 0 4px">${title}</h1>
<p>${escape(orderLabel)}${testLabel ? ` · ${testLabel}` : ''}</p>
<table style="width:100%;border-collapse:collapse"><tbody>
${items.map(({ name, price }) => `<tr><td style="padding:8px 0;border-top:1px solid #cccccc">${escape(name)}</td><td align="right" style="padding:8px 0 8px 12px;border-top:1px solid #cccccc">${escape(price)}</td></tr>`).join('\n')}
<tr><th align="left" style="padding:8px 0;border-top:1px solid #cccccc">Итого</th><td align="right" style="padding:8px 0 8px 12px;border-top:1px solid #cccccc"><strong>${escape(total)}</strong></td></tr>
</tbody></table>
<p style="text-align:center;margin:24px 0"><a href="${escape(accessUrl)}" style="display:inline-block;padding:12px 24px;border:1px solid ${accent};border-radius:8px;color:${ink};font-weight:bold">Мои заказы</a></p>
<p>${instruction}</p><p><small>${receipt}</small></p>
</div></body></html>`,
    };
}
