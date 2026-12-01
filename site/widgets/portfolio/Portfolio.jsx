import Image from '../../components/Image.jsx';
import Section from '../../runtime/Section.jsx';
import styles from './portfolio.module.css';

/**
 * @kroy-title Портфолио
 * @kroy-category Контент
 * @kroy-contract portfolio
 *
 * @param {number} [props.columns=2] - Количество колонок
 * @kroy columns widget=number min=1 max=3
 */
export default function Portfolio({ data, options = {} }) {
    const { projects } = data;
    if (!projects.length) return null;

    const numericColumns = Number(options.columns ?? 2);
    const columns = Number.isFinite(numericColumns) ? Math.min(3, Math.max(1, Math.round(numericColumns))) : 2;

    return (
        <Section className={styles.section} aria-label="Портфолио">
            <ul className={styles.grid} data-columns={columns} role="list">
                {projects.map(({ image, title, description, href }, index) => {
                    const Card = href ? 'a' : 'div';

                    return (
                        <li key={index}>
                            <Card
                                className={styles.card}
                                href={href || undefined}
                                aria-label={href && !title && !description ? 'Открыть проект' : undefined}
                            >
                                <Image src={image} className={styles.image} />
                                {(title || href) && (
                                    <div className={styles.titleRow}>
                                        {title && <h2 className={styles.title}>{title}</h2>}
                                        {href && <span className={styles.arrow} aria-hidden="true">↗</span>}
                                    </div>
                                )}
                                {description && <p className={styles.description}>{description}</p>}
                            </Card>
                        </li>
                    );
                })}
            </ul>
        </Section>
    );
}
