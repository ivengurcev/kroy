import { useEffect, useId, useState } from 'react';
import Modal from '../components/Modal.jsx';
import FormField from '../components/FormField.jsx';
import buttonStyles from '../components/ProductCards.module.css';
import { createPaymentStarter, loadCheckout } from './client.mjs';
import styles from './CheckoutModal.module.css';

export default function CheckoutModal({ productId, onClose }) {
    const titleId = useId();
    const [checkout, setCheckout] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [start] = useState(() => createPaymentStarter(productId, {
        onLoading: setBusy, onError: setError, navigate: (url) => window.location.assign(url),
    }));

    useEffect(() => {
        const controller = new AbortController();
        loadCheckout(productId, controller.signal).then((result) => {
            if (!controller.signal.aborted) setCheckout(result);
        }).catch(() => {
            if (!controller.signal.aborted) setError('Не удалось открыть форму оплаты. Попробуйте ещё раз.');
        });
        return () => controller.abort();
    }, [productId]);

    function submit(event) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        void start({ email: fields.get('email'), phone: fields.get('phone') });
    }

    return <Modal open onClose={() => { if (!busy) onClose(); }} labelledBy={titleId}>
        <div className={styles.content}>
            <h2 className={styles.title} id={titleId}>Оформление заказа</h2>
            {!checkout && !error && <p role="status">Загружаем заказ…</p>}
            {checkout && <form className={styles.content} onSubmit={submit} aria-busy={busy}>
                <p>{checkout.name}</p>
                <FormField label="Email">
                    <input type="email" name="email" autoComplete="email" defaultValue={checkout.email} maxLength={254} required />
                </FormField>
                <FormField label="Телефон">
                    <input type="tel" name="phone" autoComplete="tel" defaultValue={checkout.phone} maxLength={32} required />
                </FormField>
                <p className={styles.total}><span>Итого</span><strong>{checkout.price} {checkout.currency}</strong></p>
                <button className={`${buttonStyles.buy} ${styles.submit}`} type="submit" disabled={busy}>
                    {busy ? 'Переход к оплате…' : 'Оплатить'}
                </button>
            </form>}
            {error && <p className={styles.error} role="alert">{error}</p>}
        </div>
    </Modal>;
}
