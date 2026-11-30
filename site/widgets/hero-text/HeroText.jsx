import RichTextContent from '../../components/RichTextContent.jsx';
import Section from '../../runtime/Section.jsx';
import { heroHeightMode, heroHeightStyle } from '../../runtime/heroHeight.js';
import styles from './heroText.module.css';

/**
 * @kroy-title Первый экран — текстовый
 * @kroy-category Основное
 * @kroy-contract hero
 * @param {'left'|'center'} [props.alignment=center] - Выравнивание
 * @param {'compact'|'normal'|'spacious'} [props.heightMode=normal] - Высота первого экрана
 * @kroy alignment optionLabels="left:Слева,center:По центру"
 * @kroy heightMode optionLabels=compact:Компактная,normal:Обычная,spacious:Просторная
 */
export default function HeroText({ data, options = {} }) {
    const { eyebrow, title, subtitle, lead, primaryAction, secondaryAction } = data;
    const heading = [title, subtitle].filter(Boolean).join('\n').trim();
    const alignment = options.alignment === 'left' ? 'left' : 'center';

    return (
        <Section className={styles.section} fullBleed style={heroHeightStyle(options)} data-height-mode={heroHeightMode(options)} data-alignment={alignment}>
            <div className={styles.inner}>
                {typeof eyebrow === 'string' && eyebrow.trim() && <p className={styles.eyebrow}>{eyebrow}</p>}
                {heading && <h1 className={styles.title}>{heading}</h1>}
                <RichTextContent value={lead} className={styles.lead} />
                {(primaryAction || secondaryAction) && (
                    <div className={styles.actions}>
                        {primaryAction && (
                            <a className={`${styles.action} ${styles.primary}`} href={primaryAction.href} data-native-navigation="">
                                {primaryAction.label}
                            </a>
                        )}
                        {secondaryAction && (
                            <a className={`${styles.action} ${styles.secondary}`} href={secondaryAction.href} data-native-navigation="">
                                {secondaryAction.label}
                            </a>
                        )}
                    </div>
                )}
            </div>
        </Section>
    );
}
