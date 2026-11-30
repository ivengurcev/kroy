import RichTextContent from '../../components/RichTextContent.jsx';
import Section from '../../runtime/Section.jsx';
import { heroHeightMode, heroHeightStyle } from '../../runtime/heroHeight.js';
import { normalizeHref } from '../../../shared/safeHref.mjs';
import styles from './heroText.module.css';

function normalizeAction(action) {
    const label = typeof action?.label === 'string' ? action.label.trim() : '';
    const href = normalizeHref(typeof action?.href === 'string' ? action.href.trim() : '', { allowContactLinks: true });
    return { label, href, variant: action?.variant === 'secondary' ? 'secondary' : 'primary' };
}

/**
 * @kroy-title Первый экран — текстовый
 * @kroy-category Основное
 * @kroy-contract hero
 * @param {'left'|'center'} [props.alignment=center] - Выравнивание
 * @param {'compact'|'normal'|'spacious'} [props.heightMode=normal] - Высота первого экрана
 * @param {{label: string, href: string, variant: 'primary'|'secondary'}[]} [props.actions] - Кнопки
 * @kroy alignment optionLabels="left:Слева,center:По центру"
 * @kroy heightMode optionLabels=compact:Компактная,normal:Обычная,spacious:Просторная
 * @kroy actions itemLabel=Действие
 * @kroy actions.label label=Подпись
 * @kroy actions.href label=Ссылка
 * @kroy actions.variant label=Вариант optionLabels=primary:Основная,secondary:Дополнительная
 */
export default function HeroText({ data, options = {} }) {
    const { eyebrow, title, subtitle, lead } = data;
    const heading = [title, subtitle].filter(Boolean).join('\n').trim();
    const alignment = options.alignment === 'left' ? 'left' : 'center';
    const actions = Array.isArray(options.actions)
        ? options.actions.map(normalizeAction).filter(({ label, href }) => label && href)
        : [];

    return (
        <Section className={styles.section} fullBleed style={heroHeightStyle(options)} data-height-mode={heroHeightMode(options)} data-alignment={alignment}>
            <div className={styles.inner}>
                {typeof eyebrow === 'string' && eyebrow.trim() && <p className={styles.eyebrow}>{eyebrow}</p>}
                {heading && <h1 className={styles.title}>{heading}</h1>}
                <RichTextContent value={lead} className={styles.lead} />
                {actions.length > 0 && (
                    <div className={styles.actions}>
                        {actions.map(({ label, href, variant }, index) => (
                            <a key={index} className={`${styles.action} ${styles[variant]}`} href={href}>
                                {label}
                            </a>
                        ))}
                    </div>
                )}
            </div>
        </Section>
    );
}
