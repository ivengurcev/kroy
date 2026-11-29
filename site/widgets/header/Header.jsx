import Image from '../../components/Image.jsx';
import { useWidgetSpacing } from '../../runtime/widgetDisplay.js';
import styles from './header.module.css';

/**
 * @kroy-title Классическая шапка
 * @kroy-contract header
 */
export default function Header({ data }) {
    return <HeaderLayout data={data} />;
}

export function HeaderLayout({ data, twoLevel = false }) {
    const spacing = useWidgetSpacing();
    const { title, logo, description, phone, phoneHref, hours, address, ctaLabel } = data;
    const action = phoneHref && (ctaLabel || phone);
    const phoneLine = phone && (phoneHref
        ? <a className={styles.ellipsis} href={phoneHref}>{phone}</a>
        : <span className={styles.ellipsis}>{phone}</span>);
    return <header className={styles.header} style={spacing}>
        {twoLevel && (address || hours || phone) && <div className={styles.top}>
            <div className={`${styles.inner} ${styles.topRow}`}>
                {address && <span className={styles.ellipsis}>{address}</span>}
                {hours && <span className={styles.ellipsis}>{hours}</span>}
                {phoneLine}
            </div>
        </div>}
        <div className={`${styles.inner} ${styles.mainRow}`}>
            {(title || logo) && <a className={styles.brand} href="/" aria-label={title ? undefined : 'Главная'}>
                <Image src={logo} className={styles.logo} />
                {(title || description) && <span className={`${styles.brandText} ${twoLevel ? styles.inlineBrandText : ''}`}>
                    {title && <span className={`${styles.name} ${styles.ellipsis}`}>{title}</span>}
                    {description && <span className={`${styles.description} ${styles.ellipsis}`}>{description}</span>}
                </span>}
            </a>}
            {!twoLevel && (address || phone || hours) && <div className={styles.contacts}>
                {phoneLine}
                {hours && <span className={styles.ellipsis}>{hours}</span>}
                {address && <span className={`${styles.address} ${styles.ellipsis}`}>{address}</span>}
            </div>}
            {action && <a className={`${styles.cta} ${!ctaLabel ? styles.mobilePhone : ''}`} href={phoneHref}>
                <span className={styles.ellipsis}>{action}</span>
            </a>}
        </div>
    </header>;
}
