import styles from './FormField.module.css';

export default function FormField({ label, children }) {
    return <label className={styles.field}>{label}{children}</label>;
}
