import Image from '../../components/Image.jsx';
import Section from '../../runtime/Section.jsx';
import { normalizeHref } from '../../../shared/safeHref.mjs';
import styles from './imageWidget.module.css';

/**
 * @kroy-title Изображение
 * @kroy-category Основное
 * @kroy-contract image
 * @param {'narrow'|'container'|'full'} [props.width=container] - Ширина
 * @param {boolean} [props.rounded=false] - Скруглённые углы
 * @param {string} [props.href] - Ссылка
 * @kroy width optionLabels="narrow:Узкая,container:По контейнеру,full:Во всю ширину"
 * @kroy rounded widget=switch
 */
export default function ImageWidget({ data, options = {} }) {
    const { image, alt, caption } = data;
    if (!image) return null;

    const width = ['narrow', 'full'].includes(options.width) ? options.width : 'container';
    const href = normalizeHref(typeof options.href === 'string' ? options.href.trim() : '', { allowContactLinks: true });
    const picture = <Image src={image} alt={alt} className={options.rounded === true ? `${styles.image} ${styles.rounded}` : styles.image} />;

    return (
        <Section>
            <figure className={styles.figure} data-width={width}>
                {href ? (
                    <a className={styles.link} href={href} aria-label={alt ? undefined : caption || 'Перейти по ссылке'}>
                        {picture}
                    </a>
                ) : picture}
                {caption && <figcaption className={styles.caption}>{caption}</figcaption>}
            </figure>
        </Section>
    );
}
