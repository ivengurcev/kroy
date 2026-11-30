import Section from '../../runtime/Section.jsx';
import Image from '../../components/Image.jsx';
import HR from '../../components/HR.jsx';
import RichTextContent from '../../components/RichTextContent.jsx';
import styles from './heroEditorial.module.css';
import { heroHeightMode, heroHeightStyle } from '../../runtime/heroHeight.js';
import { heroPhotoOptions } from '../../runtime/heroPhotoOptions.js';
import { normalizeImageSource } from '../../../shared/imageSource.mjs';
import { normalizeRichText } from '../../../shared/richText.mjs';

/**
 * @kroy-title Первый экран — журнальный
 * @kroy-category Основное
 * @kroy-contract hero
 * @param {boolean} [props.showContacts=true] - Отображать контакты
 * @param {'compact'|'normal'|'spacious'} [props.heightMode=normal] - Высота первого экрана
 * @param {'left'|'center'|'right'} [props.photoPosition=center] - Положение фотографии
 * @param {string} [props.photo] - Фотография
 * @param {string} [props.captionTitle] - Заголовок плашки
 * @param {string} [props.description] - Текст плашки
 * @param {{icon: string, text: string}[]} [props.features] - Тезисы
 * @kroy showContacts widget=switch
 * @kroy heightMode optionLabels=compact:Компактный,normal:Обычный,spacious:Просторный
 * @kroy photoPosition optionLabels=left:Слева,center:Центр,right:Справа
 * @kroy photo widget=image aspectRatio=3:4 maxWidth=1600
 * @kroy description widget=richtext
 * @kroy features.icon widget=image format=media maxWidth=512 label=Иконка
 * @kroy features.text widget=richtext label=Текст
 */
export default function HeroEditorial({ data, options = {} }) {
    const { eyebrow, title, subtitle, lead, socials = [] } = data;
    const { photo, captionTitle, description } = heroPhotoOptions(options);
    const features = Array.isArray(options.features)
        ? options.features.map((feature) => ({
            icon: normalizeImageSource(feature?.icon),
            text: normalizeRichText(feature?.text),
        })).filter(({ text }) => text)
        : [];
    const photoPosition = ['left', 'center', 'right'].includes(options.photoPosition) ? options.photoPosition : 'center';
    const hasCaption = captionTitle || description;
    return (
        <Section className={styles.section} fullBleed style={heroHeightStyle(options)} data-height-mode={heroHeightMode(options)}>
            <div className={`${styles.scene} ${photo ? styles.withPhoto : ''}`}>
                {photo && (
                    <div className={styles.photo} aria-hidden="true" style={{
                        backgroundImage: `url(${JSON.stringify(photo)})`,
                        backgroundPosition: `${photoPosition} top`,
                    }} />
                )}
                <div className={styles.inner}>
                    {(eyebrow || title || subtitle) && (
                        <header className={styles.heading}>
                            {eyebrow && <p className={styles.eyebrow}>{eyebrow}</p>}
                            {(title || subtitle) && (
                                <h1 className={styles.title}>
                                    {title && <span>{title}</span>}
                                    {subtitle && <span className={styles.subtitle}>{subtitle}</span>}
                                </h1>
                            )}
                            {(title || subtitle) && <HR className={styles.rule} />}
                        </header>
                    )}
                    {(lead || features.length > 0) && (
                        <div className={styles.story}>
                            <RichTextContent value={lead} className={styles.lead} />
                            {features.length > 0 && (
                                <ul className={styles.features}>
                                    {features.map(({ icon, text }, index) => (
                                        <li className={styles.feature} key={index}>
                                            {icon && <span className={styles.featureIcon}><Image src={icon} monochrome className={styles.featureImage} /></span>}
                                            <RichTextContent value={text} />
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}
                    {(hasCaption) && (
                        <div className={styles.footer}>
                            {hasCaption && (
                                <div className={styles.caption}>
                                    {captionTitle && <p className={styles.captionTitle}>{captionTitle}</p>}
                                    <RichTextContent value={description} className={styles.description} />
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
            {options.showContacts !== false && socials.length > 0 && (
                <nav className={styles.socials} aria-label="Социальные сети">
                    {socials.map(({ name, link }, index) => (
                        <a key={`${name}-${link}-${index}`} href={link} target="_blank" rel="noopener noreferrer">{name}</a>
                    ))}
                </nav>
            )}
        </Section>
    );
}
