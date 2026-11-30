import { useRef } from 'react';
import Image from '../../components/Image.jsx';
import MenuLinks from '../../components/MenuLinks.jsx';
import useActiveMenuSection from '../../runtime/useActiveMenuSection.js';
import useMenuDisclosure from '../../runtime/useMenuDisclosure.js';
import { useWidgetSpacing } from '../../runtime/widgetDisplay.js';
import styles from './headerMinimal.module.css';

/**
 * @kroy-title Минимальная шапка
 * @kroy-contract header
 * @param {{type: string, pageId: string, label: string, url: string}[]} [props.items] - Пункты меню
 * @param {string} [props.actionLabel] - Текст кнопки
 * @param {string} [props.actionHref] - Ссылка кнопки
 * @kroy items widget=menu-items
 */
export default function HeaderMinimal({ data, context }) {
    const { title, logo, items, action } = data;
    const menu = context.pageMenu;
    const nav = useRef(null);
    const hasNavigation = items.length > 0 || Boolean(action);
    const { mobile, toggle, onLinkClick } = useMenuDisclosure(hasNavigation);
    const section = useActiveMenuSection(nav, items, menu);
    const spacing = useWidgetSpacing();
    if (!title && !logo && !hasNavigation) return null;

    return <header className={styles.header} style={spacing}>
        <div className={styles.inner}>
            {(title || logo) && (
                <a className={styles.brand} href={menu?.pageHref?.('/') ?? '/'} data-site-menu-page aria-label={title ? undefined : 'Главная'}>
                    <Image src={logo} className={styles.logo} />
                    {title && <span className={styles.name}>{title}</span>}
                </a>
            )}
            {hasNavigation && <nav ref={nav} className={styles.navigation} aria-label="Меню">
                <details ref={mobile} className={styles.mobile}>
                    <summary ref={toggle} className={styles.toggle} aria-label="Меню">
                        <svg className={styles.openIcon} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path d="M3 6h18M3 12h18M3 18h18" />
                        </svg>
                        <svg className={styles.closeIcon} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path d="m6 6 12 12M18 6 6 18" />
                        </svg>
                    </summary>
                    <div className={styles.mobilePanel}>
                        {items.length > 0 && <MenuLinks items={items} menu={menu} section={section} className={styles.links} onLinkClick={onLinkClick} />}
                        {action && <a className={styles.action} href={action.href} onClick={onLinkClick}>{action.label}</a>}
                    </div>
                </details>
                <div className={styles.desktop}>
                    {items.length > 0 && <MenuLinks items={items} menu={menu} section={section} className={styles.links} />}
                    {action && <a className={styles.action} href={action.href}>{action.label}</a>}
                </div>
            </nav>}
        </div>
    </header>;
}
