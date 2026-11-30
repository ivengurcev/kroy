import { normalizeImageSource } from '../../../shared/imageSource.mjs';

/**
 * @kroy-title Изображение
 * @kroy-category Основное
 * @kroy-contract image
 * @kroy-default-widget @kroy/image
 * @param {object} props
 * @param {string} [props.image] - Изображение
 * @param {string} [props.alt] - Альтернативный текст
 * @param {string} [props.caption] - Подпись
 * @kroy image widget=image format=media crop=false
 */
export default function prepareImage({ props = {} }) {
    return {
        image: normalizeImageSource(props.image),
        alt: typeof props.alt === 'string' ? props.alt.trim() : '',
        caption: typeof props.caption === 'string' ? props.caption.trim() : '',
    };
}
