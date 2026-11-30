import { useEffect, useRef } from 'react';
import MenuLinks from '../../components/MenuLinks.jsx';
import { useWidgetSpacing } from '../../runtime/widgetDisplay.js';
import useActiveMenuSection from '../../runtime/useActiveMenuSection.js';
import useMenuDisclosure from '../../runtime/useMenuDisclosure.js';
import styles from './menuHorizontal.module.css';

/**
 * @kroy-title Горизонтальное меню
 * @kroy-contract menu
 * @param {object} props
 * @param {boolean} [props.sticky=false] - Закреплять при прокрутке
 * @kroy sticky widget=switch
 */
export default function MenuHorizontal({ data, options = {}, context }) {
    const menu = context.pageMenu;
    const nav = useRef(null);
    const { mobile, toggle, onLinkClick } = useMenuDisclosure(data.length > 0);
    const spacing = useWidgetSpacing();
    const section = useActiveMenuSection(nav, data, menu);

    useEffect(() => {
        if (!options.sticky || !nav.current) return undefined;
        const element = nav.current.closest('[data-page-menu-sticky]');
        if (!element) return undefined;
        const region = element.parentElement;
        const update = () => region.style.setProperty('--site-menu-height', `${element.offsetHeight}px`);
        update();
        if (typeof ResizeObserver === 'undefined') return () => region.style.removeProperty('--site-menu-height');
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => {
            observer.disconnect();
            region.style.removeProperty('--site-menu-height');
        };
    }, [options.sticky, data.length]);

    if (!data.length) return null;
    return <nav ref={nav} className={styles.menu} style={spacing} aria-label="Меню">
        <details className={styles.mobile} ref={mobile}>
            <summary className={styles.toggle} ref={toggle} aria-label="Меню">
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" aria-hidden="true">
                    <path d="M3 6h18M3 12h18M3 18h18" />
                </svg>
            </summary>
            <MenuLinks className={styles.mobileLinks} items={data} menu={menu} section={section} onLinkClick={onLinkClick} />
        </details>
        <MenuLinks className={styles.desktopLinks} items={data} menu={menu} section={section} />
    </nav>;
}
