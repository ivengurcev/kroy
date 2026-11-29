import Section from '../../runtime/Section.jsx';
import styles from './fileDownload.module.css';

/**
 * @kroy-title Ссылка на скачивание
 * @kroy-contract file-download
 */
export default function FileDownload({ data }) {
    if (!data.href) return null;

    return <Section>
        <div className={styles.inner}>
            <a className={styles.link} href={data.href} download>{data.linkText}</a>
        </div>
    </Section>;
}
