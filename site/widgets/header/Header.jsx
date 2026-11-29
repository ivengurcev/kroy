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
    const { title, logo, description, phone, phoneHref, hours, address, locationHref, ctaLabel, ctaHref, navigation } = data;
    const phoneLine = phone && (phoneHref ? <a className={styles.phone} href={phoneHref}>{phone}</a> : <span>{phone}</span>);
    return <header className={styles.header} style={spacing}>
        {twoLevel && (address || locationHref || hours || phone) && <div className={styles.top}>
            <div className={`${styles.inner} ${styles.topRow}`}>
                {(address || locationHref) && <div className={styles.location}>
                    {address && <span>{address}</span>}
                    {locationHref && <a href={locationHref}>На карте</a>}
                </div>}
                {hours && <span>{hours}</span>}
                {phoneLine}
            </div>
        </div>}
        <div className={`${styles.inner} ${styles.mainRow}`}>
            {(title || logo) && <a className={styles.brand} href="/" aria-label={title ? undefined : 'Главная'}>
                <Image src={logo} className={styles.logo} />
                {(title || description) && <span className={`${styles.brandText} ${twoLevel ? styles.inlineBrandText : ''}`}>
                    {title && <span className={styles.name}>{title}</span>}
                    {description && <span className={styles.description}>{description}</span>}
                </span>}
            </a>}
            {!twoLevel && (phone || hours) && <div className={styles.contacts}>
                {phoneLine}
                {hours && <span>{hours}</span>}
            </div>}
            {ctaLabel && ctaHref && <a className={styles.cta} href={ctaHref}>{ctaLabel}</a>}
        </div>
        {!!navigation.length && <nav className={`${styles.inner} ${styles.navigation}`} aria-label="Навигация сайта">
            <ul>{navigation.map(({ href, label }, index) => <li key={`${href}-${index}`}><a href={href}>{label}</a></li>)}</ul>
        </nav>}
    </header>;
}
