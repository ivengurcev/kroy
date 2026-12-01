import Image from '../../components/Image.jsx';
import RichTextContent from '../../components/RichTextContent.jsx';
import Section from '../../runtime/Section.jsx';
import styles from './feature.module.css';

/**
 * @kroy-title Преимущество
 * @kroy-category Контент
 * @kroy-contract feature
 *
 * @param {object} props
 * @param {'bottom'|'left'|'right'} [props.imagePosition=bottom] - Положение изображения
 * @kroy imagePosition optionLabels=bottom:Снизу,left:Слева,right:Справа
 */
export default function Feature({ data, options = {} }) {
    const { title, description, image, alt } = data;
    const hasCopy = Boolean(title || description);
    if (!hasCopy && !image) return null;

    return (
        <Section className={styles.section}>
            <div className={styles.panel} data-image-position={options.imagePosition}>
                {hasCopy && (
                    <div className={styles.copy}>
                        {title && <h2 className={styles.title}>{title}</h2>}
                        <RichTextContent value={description} />
                    </div>
                )}
                <Image src={image} alt={alt} className={styles.image} />
            </div>
        </Section>
    );
}
