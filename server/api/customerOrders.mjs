import { listCustomerOrders } from '../../db/orders.mjs';
import { getSiteSessionUser } from '../auth.mjs';
import getCurrentSite from './siteContext.mjs';
import { noStore } from './authRequests.mjs';
import { apiLog } from '../apiDiagnostics.mjs';

export default async function getCustomerOrders(c) {
    c.header('Cache-Control', 'no-store');
    const offset = Number(c.req.query('offset') ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) {
        return c.json({ error: 'Некорректное смещение.' }, 400, noStore);
    }
    try {
        const site = await getCurrentSite(c);
        if (!site) return c.json({ error: 'Сайт не найден.' }, 404, noStore);
        const user = await getSiteSessionUser(c.get('authUser'), site);
        if (!user) return c.json({ error: 'Войдите, чтобы просмотреть заказы.' }, 401, noStore);
        return c.json(await listCustomerOrders(site.id, user.id, offset), 200, noStore);
    } catch {
        apiLog.error('Failed to load customer orders');
        return c.json({ error: 'Не удалось загрузить заказы.' }, 500, noStore);
    }
}
