import { isDocumentMediaId } from '../../../shared/documentMedia.mjs';

/**
 * @kroy-title Скачивание файла
 * @kroy-category Контент
 * @kroy-contract file-download
 * @kroy-default-widget @kroy/file-download
 * @param {object} props
 * @param {string} [props.file] - Файл
 * @kroy file widget=document-file
 * @param {string} [props.linkText="Скачать документ"] - Текст ссылки
 */
export default function prepareFileDownload({ props }) {
    if (!isDocumentMediaId(props.file?.id)) return { href: '' };

    const linkText = typeof props.linkText === 'string' ? props.linkText.trim() : '';
    return {
        href: `/api/media/${props.file.id}`,
        linkText: linkText || 'Скачать документ',
    };
}
