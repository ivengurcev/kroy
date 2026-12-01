import { normalizeImageSource } from '../../../shared/imageSource.mjs';
import { normalizeRichText } from '../../../shared/richText.mjs';

/**
 * @kroy-title Преимущество
 * @kroy-category Контент
 * @kroy-anchor
 * @kroy-contract feature
 * @kroy-default-widget @kroy/feature
 *
 * @param {object} props
 * @param {string} props.title - Заголовок
 * @param {string} [props.description] - Описание
 * @param {string} [props.image] - Изображение
 * @param {string} [props.alt] - Альтернативный текст
 *
 * @kroy description widget=richtext
 * @kroy image widget=image format=media crop=false
 */
export default function prepareFeature({ props = {} }) {
    return {
        title: typeof props.title === 'string' ? props.title.trim() : '',
        description: normalizeRichText(props.description),
        image: normalizeImageSource(props.image),
        alt: typeof props.alt === 'string' ? props.alt.trim() : '',
    };
}
