import Section from '../../runtime/Section.jsx';
import CardCarousel from '../../components/CardCarousel.jsx';
import MaterialCard from '../material-cards/MaterialCard.jsx';
import cardStyles from '../material-cards/materialCards.module.css';
import styles from './materialCarousel.module.css';

/**
 * @kroy-title Карусель материалов
 * @kroy-category Материалы
 * @kroy-contract materials-list
 */
export default function MaterialCarousel({ data }) {
    const { title, items } = data;
    return (
        <Section className={styles.section}>
            <div className={styles.inner}>
                {title && <h2 className={cardStyles.heading}>{title}</h2>}
                {items.length
                    ? <CardCarousel label={title || 'Материалы'}>
                        {items.map((material) => <MaterialCard key={material.slug} material={material} heading={title ? 'h3' : 'h2'} />)}
                    </CardCarousel>
                    : <p className={styles.empty} role="status">Опубликованных материалов пока нет.</p>}
            </div>
        </Section>
    );
}
