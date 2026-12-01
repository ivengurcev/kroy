import { normalizeRichText } from '../../../shared/richText.mjs';

/**
 * @kroy-title Заголовок
 * @kroy-category Контент
 * @kroy-anchor
 * @kroy-contract heading
 * @kroy-default-widget @kroy/heading
 *
 * @param {object} props
 * @param {string} [props.eyebrow] - Надпись над заголовком
 * @param {string} props.title - Заголовок секции
 * @param {string} [props.description] - Описание
 *
 * @kroy description widget=richtext
 */
export default function prepareHeading({ props = {} }) {
    return {
        eyebrow: typeof props.eyebrow === 'string' ? props.eyebrow.trim() : '',
        title: typeof props.title === 'string' ? props.title.trim() : '',
        description: normalizeRichText(props.description),
    };
}
