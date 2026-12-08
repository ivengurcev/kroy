import { useEffect, useRef } from 'react';
import Icon from './Icon.jsx';
import styles from './Modal.module.css';

export default function Modal({ open, onClose, children, labelledBy, describedBy }) {
    const ref = useRef(null);

    useEffect(() => {
        if (!open) return undefined;
        const dialog = ref.current;
        const { ownerDocument } = dialog;
        const previousFocus = ownerDocument.activeElement;
        dialog.showModal();
        return () => {
            if (dialog.open) dialog.close();
            // On unmount the element may already be detached when the effect is cleaned up.
            if (ownerDocument.activeElement === ownerDocument.body && previousFocus?.isConnected) {
                previousFocus.focus({ preventScroll: true });
            }
        };
    }, [open]);

    return <dialog ref={ref} className={styles.dialog}
        aria-modal="true" aria-labelledby={labelledBy} aria-describedby={describedBy}
        aria-label={labelledBy ? undefined : 'Диалоговое окно'}
        onCancel={(event) => {
            event.preventDefault();
            onClose();
        }}
        onClose={(event) => {
            if (open && !event.currentTarget.open) onClose();
        }}>
        <button type="button" className={styles.closeButton} aria-label="Закрыть окно" onClick={onClose}>
            <Icon name="close" size={20} />
        </button>
        {children}
    </dialog>;
}
