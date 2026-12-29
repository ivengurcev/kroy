import { useEffect, useState } from 'react';
import styles from '../styles/SiteTheme.module.css';
import SeparatorContext from './separatorContext.js';

function getPaletteStyle(theme, palette) {
    if (!theme || !['light', 'dark'].includes(palette)) return undefined;
    return { ...theme[palette], colorScheme: palette };
}

export function SiteTheme({ children, tokens, theme, className, enabled = true, ...attributes }) {
    const [systemPalette, setSystemPalette] = useState('light');
    const mode = enabled ? theme?.mode : undefined;
    const palette = mode === 'system' ? systemPalette : mode;

    useEffect(() => {
        if (mode !== 'system') return undefined;

        const media = window.matchMedia('(prefers-color-scheme: dark)');
        const update = () => setSystemPalette(media.matches ? 'dark' : 'light');
        update();
        media.addEventListener('change', update);
        return () => media.removeEventListener('change', update);
    }, [mode]);

    const separator = theme?.separatorUrl ? { src: theme.separatorUrl, mimeType: theme.separatorMimeType } : null;
    const themeClass = enabled ? [styles.theme, className].filter(Boolean).join(' ') : className;
    return <SeparatorContext.Provider value={enabled ? separator : null}><div {...attributes} className={themeClass} style={enabled ? tokens ?? getPaletteStyle(theme, palette) : undefined}>{children}</div></SeparatorContext.Provider>;
}

export default SiteTheme;
