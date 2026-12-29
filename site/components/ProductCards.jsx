import { useEffect, useState } from 'react';
import { paymentIsAvailable } from '../payments/client.mjs';
import CheckoutModal from '../payments/CheckoutModal.jsx';
import styles from './ProductCards.module.css';

export function ProductCard({ product, paymentEnabled }) {
    const [checkoutOpen, setCheckoutOpen] = useState(false);
    return <article className={styles.card}>
        {product.mediaId && <img className={styles.image} src={`/api/media/${product.mediaId}`} alt="" />}
        <div className={styles.body}><h3>{product.name}</h3>{product.description && <p>{product.description}</p>}<div className={styles.footer}>
            <strong>{product.price} ₽</strong>
            {paymentEnabled && Number(product.price) > 0 && <button className={styles.buy} type="button" onClick={() => setCheckoutOpen(true)}>
                {product.type === 'service' ? 'Оплатить консультацию' : 'Купить'}
            </button>}
        </div></div>
        {checkoutOpen && <CheckoutModal productId={product.id} onClose={() => setCheckoutOpen(false)} />}
    </article>;
}

export default function ProductCards({ products = [] }) {
    const [paymentEnabled, setPaymentEnabled] = useState(false);
    const hasProducts = products.length > 0;
    useEffect(() => {
        if (!hasProducts) { setPaymentEnabled(false); return undefined; }
        const controller = new AbortController();
        paymentIsAvailable(controller.signal)
            .then((enabled) => { if (!controller.signal.aborted) setPaymentEnabled(enabled); })
            .catch(() => { if (!controller.signal.aborted) setPaymentEnabled(false); });
        return () => controller.abort();
    }, [hasProducts]);
    if (!hasProducts) return null;
    return <div className={styles.grid}>{products.map((product) => <ProductCard product={product} paymentEnabled={paymentEnabled} key={product.id} />)}</div>;
}
