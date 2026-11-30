export default function MenuLinks({ items, menu, section, className, onLinkClick }) {
    const activeAnchor = items.some(({ type, href }) => type === 'anchor' && href === section);
    return <ul className={className}>
        {items.map(({ type, href, label }, index) => {
            const isPage = type === 'page';
            const current = type === 'anchor' && href === section ? 'location'
                : isPage && !activeAnchor && href === menu?.path ? 'page' : undefined;
            return <li key={`${type}-${href}-${index}`}>
                <a href={isPage ? menu?.pageHref?.(href) ?? href : href}
                    aria-current={current}
                    data-native-navigation={type === 'external' || undefined}
                    data-site-menu-page={isPage || undefined}
                    onClick={onLinkClick}><span>{label}</span></a>
            </li>;
        })}
    </ul>;
}
