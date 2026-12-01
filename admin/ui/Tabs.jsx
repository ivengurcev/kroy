import Icon from './Icon.jsx';
import styles from './Tabs.module.css';

export default function Tabs({ items, activeIndex = 0, className = '', ariaLabel, onSelect }) {
    return (
        <nav className={`${styles.tabs} ${className}`} aria-label={ariaLabel}>
            {items.map((item, index) => (
                <button className={index === activeIndex ? styles.active : ''} type="button" title={item.label} disabled={item.disabled} key={item.id ?? item.label} onClick={() => onSelect?.(index, item)}>
                    {item.icon && <Icon className={styles.tabIcon} name={item.icon} size={16} />}
                    <span>{item.label}</span>
                </button>
            ))}
        </nav>
    );
}
