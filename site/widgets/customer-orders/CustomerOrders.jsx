import { useEffect, useState } from 'react';
import Section from '../../runtime/Section.jsx';
import { CUSTOMER_ORDERS_API } from '../../../shared/systemPages.mjs';
import styles from './customerOrders.module.css';

const demoOrders = [
    { orderNumber: '100003', fulfillmentStatus: 'pending', total: '499.00', currency: 'RUB',
        items: [{ name: 'Товар из каталога', unitPrice: '499.00', quantity: 1 }] },
    { orderNumber: '100001', fulfillmentStatus: 'completed', total: '1500.00', currency: 'RUB',
        items: [{ name: 'Онлайн-консультация', unitPrice: '1500.00', quantity: 1 }] },
];
const amount = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (value, currency) => `${amount.format(value)} ${currency}`;

function OrderCard({ order }) {
    return <article className={styles.card}>
        <header className={styles.row}>
            <h2>Заказ № {order.orderNumber}</h2>
            <span className={styles.status}>{order.fulfillmentStatus === 'completed' ? 'Выполнен' : 'Оплачен'}</span>
        </header>
        {order.isTest && <p>Тестовый заказ</p>}
        <ul className={styles.items}>
            {order.items.map((item, index) => <li className={styles.row} key={index}>
                <span>{item.name}{item.quantity > 1 && ` × ${item.quantity}`}</span>
                <span>{money(item.unitPrice, order.currency)}</span>
            </li>)}
        </ul>
        <div className={`${styles.row} ${styles.total}`}><span>Итого</span><strong>{money(order.total, order.currency)}</strong></div>
    </article>;
}

/**
 * @kroy-title Карточки заказов
 * @kroy-category Системные
 * @kroy-contract customer-orders
 */
export default function CustomerOrders({ data, context }) {
    const [page, setPage] = useState(0);
    const [result, setResult] = useState(null);
    const [revision, setRevision] = useState(0);
    const live = context.dynamic && !context.preview;
    useEffect(() => {
        if (!live) return undefined;
        const controller = new AbortController();
        fetch(`${CUSTOMER_ORDERS_API}?offset=${page * 50}`, { signal: controller.signal, cache: 'no-store' })
            .then(async (response) => {
                if (response.status === 401) return { status: 'unauthorized' };
                if (!response.ok) throw new Error();
                return { status: 'ready', ...await response.json() };
            }).then((data) => {
                if (!controller.signal.aborted) setResult({ ...data, page, revision });
            }).catch(() => {
                if (!controller.signal.aborted) setResult({ status: 'error', page, revision });
            });
        return () => controller.abort();
    }, [live, page, revision]);

    const loaded = context.preview ? { status: 'ready', orders: demoOrders }
        : live && result?.page === page && result.revision === revision ? result : null;
    return <Section>
        <div className={styles.inner}>
            <h1 className={styles.title}>{data.title}</h1>
            {!loaded && <p role="status">Загружаем заказы…</p>}
            {loaded?.status === 'unauthorized' && <p role="status">Чтобы увидеть свои заказы, откройте ссылку из письма или <a className={styles.signInLink} href="/auth/signin?callbackUrl=%2Fmy-orders" data-native-navigation>войдите с паролем</a>.</p>}
            {loaded?.status === 'error' && <div>
                <p role="alert">Не удалось загрузить заказы.</p>
                <button className={styles.button} type="button" onClick={() => setRevision((value) => value + 1)}>Повторить</button>
            </div>}
            {loaded?.status === 'ready' && <>
                {loaded.orders.length ? <div className={styles.cards}>
                    {loaded.orders.map((order) => <OrderCard key={order.orderNumber} order={order} />)}
                </div> : <p role="status">Оплаченных заказов пока нет.</p>}
                {(page > 0 || loaded.hasMore) && <nav className={styles.pages} aria-label="Страницы заказов">
                    <button className={styles.button} type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Назад</button>
                    <button className={styles.button} type="button" disabled={!loaded.hasMore} onClick={() => setPage(page + 1)}>Далее</button>
                </nav>}
            </>}
        </div>
    </Section>;
}
