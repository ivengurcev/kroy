import { useEffect, useId, useState } from 'react';
import Icon from '../components/Icon.jsx';
import Modal from '../components/Modal.jsx';
import { SiteTheme } from '../runtime/SiteRoot.jsx';
import { MY_ORDERS_PATH } from '../../shared/systemPages.mjs';
import styles from './OrderResultModal.module.css';

const ORDER_PARAMETER = 'oysite_order';
const validToken = /^[a-f0-9]{64}$/;
const failedStatuses = {
    order_canceled: {
        title: 'Оплата отменена',
        description: 'Заказ не оплачен.',
    },
    order_denied: {
        title: 'Платёж отклонён банком',
        description: 'Заказ не оплачен.',
    },
};

function orderResult(order, problem) {
    if (problem === 'invalid') return { icon: 'alert', title: 'Заказ не найден', description: 'Ссылка на заказ недействительна.' };
    if (problem === 'lookup') return { icon: 'alert', title: 'Не удалось проверить оплату', description: 'Попробуйте обновить статус позже.' };
    if (order?.paymentStatus === 'paid') {
        return {
            icon: 'check', title: 'Оплата подтверждена',
            description: order.fulfillmentStatus === 'completed'
                ? 'Заказ оплачен и выполнен.'
                : 'Ваш заказ оплачен.',
        };
    }
    if (Object.hasOwn(failedStatuses, order?.providerStatus)) return { icon: 'alert', ...failedStatuses[order.providerStatus] };
    return {
        icon: 'clock', title: 'Ожидаем подтверждение оплаты',
        description: 'Если вы уже оплатили заказ, статус обновится после получения подтверждения от Prodamus.',
    };
}

function OrderStatus({ token, onClose, theme, tokens }) {
    const titleId = useId();
    const descriptionId = useId();
    const isValid = validToken.test(token);
    const [order, setOrder] = useState(null);
    const [problem, setProblem] = useState(isValid ? null : 'invalid');
    const [revision, setRevision] = useState(0);

    useEffect(() => {
        if (!isValid) return undefined;
        const controller = new AbortController();
        let timer;
        let attempts = 0;

        async function refresh() {
            try {
                const response = await fetch(`/api/payments/orders/${token}`, { cache: 'no-store', signal: controller.signal });
                if (controller.signal.aborted) return;
                if (response.status === 404) {
                    setOrder(null);
                    setProblem('invalid');
                    return;
                }
                if (!response.ok) throw new Error('Не удалось получить состояние заказа.');
                const result = await response.json();
                if (controller.signal.aborted) return;
                setOrder(result);
                setProblem(null);
                if (result.paymentStatus !== 'paid' && !Object.hasOwn(failedStatuses, result.providerStatus) && ++attempts < 20) {
                    timer = setTimeout(refresh, 3000);
                }
            } catch (error) {
                if (!controller.signal.aborted && error?.name !== 'AbortError') setProblem('lookup');
            }
        }

        refresh();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [isValid, token, revision]);

    const result = orderResult(order, problem);
    const paid = !problem && order?.paymentStatus === 'paid';
    const showOrders = paid && order.canOpenMyOrders;

    function openOrders(event) {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onClose();
        window.location.assign(MY_ORDERS_PATH);
    }

    return <SiteTheme theme={theme} tokens={tokens} className={styles.theme}>
        <Modal open onClose={onClose} labelledBy={titleId} describedBy={descriptionId}>
            <div className={styles.content}>
                <div className={styles.status} role="status">
                    <span className={styles.statusIcon} data-icon={result.icon}><Icon name={result.icon} size={32} /></span>
                    {order?.isTest && <p className={styles.testOrder}>Тестовый заказ</p>}
                    <h2 id={titleId} className={styles.title}>{result.title}</h2>
                    <p id={descriptionId} className={styles.description}>{result.description}</p>
                    {order?.orderNumber && <dl className={styles.number}>
                        <dt>Номер заказа</dt>
                        <dd>{order.orderNumber}</dd>
                    </dl>}
                    {paid && !showOrders && <p className={styles.description}>{order.customerEmailExpected
                        ? 'Информация о заказе и ссылка для доступа будут отправлены на вашу электронную почту.'
                        : 'Если у вас есть письмо со ссылкой «Мои заказы», откройте его. Иначе обратитесь к продавцу.'}</p>}
                </div>
                <div className={styles.actions}>
                    {showOrders && <a className={`${styles.primaryButton} ${styles.ordersLink}`} href={MY_ORDERS_PATH} data-native-navigation onClick={openOrders}>Мои заказы</a>}
                    <button className={showOrders ? styles.secondaryButton : styles.primaryButton} type="button" onClick={onClose}>
                        {paid && !showOrders ? 'Продолжить' : 'Закрыть'}
                    </button>
                    {isValid && order?.paymentStatus !== 'paid' && <button className={styles.secondaryButton} type="button"
                        onClick={() => setRevision((value) => value + 1)}>Обновить статус</button>}
                </div>
            </div>
        </Modal>
    </SiteTheme>;
}

export default function OrderResultModal({ theme, tokens }) {
    const [token, setToken] = useState(null);

    useEffect(() => {
        const syncToken = () => setToken(new URLSearchParams(window.location.search).get(ORDER_PARAMETER));
        syncToken();
        window.addEventListener('popstate', syncToken);
        return () => window.removeEventListener('popstate', syncToken);
    }, []);

    function close() {
        const url = new URL(window.location.href);
        // Keep the original encoding of all unrelated parameters.
        url.search = url.search.slice(1).split('&')
            .filter((entry) => !new URLSearchParams(`?${entry}`).has(ORDER_PARAMETER)).join('&');
        window.history.replaceState(window.history.state, '', url);
        setToken(null);
    }

    if (token === null) return null;
    return <OrderStatus key={token} token={token} onClose={close} theme={theme} tokens={tokens} />;
}
