import RichTextContent from '../../components/RichTextContent.jsx';
import Section from '../../runtime/Section.jsx';
import styles from './heading.module.css';

/**
 * @kroy-title Заголовок
 * @kroy-category Контент
 * @kroy-contract heading
 *
 * @param {object} props
 * @param {'left'|'center'|'right'} [props.alignment=center] - Выравнивание
 * @kroy alignment optionLabels="left:Слева,center:По центру,right:Справа"
 */
export default function Heading({ data, options = {} }) {
    const { eyebrow, title, description } = data;

    return (
        <Section>
            <div className={styles.inner} data-alignment={options.alignment}>
                {eyebrow && <p className={styles.eyebrow}>{eyebrow}</p>}
                {title && <h2 className={styles.title}>{title}</h2>}
                <RichTextContent value={description} className={styles.description} />
            </div>
        </Section>
    );
}
