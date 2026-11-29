import { normalizeRichText } from '../../../shared/richText.mjs';

/**
 * @kroy-title Текст
 * @kroy-anchor
 * @kroy-contract text
 * @kroy-default-widget @kroy/text
 * @kroy-category Основное
 *
 * @param {object} props
 * @param {string} props.title - Заголовок секции
 * @param {string} [props.lead] - Вводный акцентный абзац
 * @param {string} props.text - Текст
 * @param {string} [props.photo] - Фотография
 * @param {string} [props.photoAlt] - Описание фотографии
 *
 * @kroy title widget=textarea
 * @kroy text widget=richtext
 * @kroy lead widget=textarea
 * @kroy photo widget=image maxWidth=1600
 * @kroy photoAlt widget=input
 */
export default function prepareText({ props }) {
    const { title = '' } = props;
    const lead = typeof props.lead === 'string' ? props.lead.trim() : '';
    const photo = typeof props.photo === 'string' ? props.photo.trim() : '';
    const photoAlt = typeof props.photoAlt === 'string' ? props.photoAlt.trim() : '';
    return { title, text: normalizeRichText(props.text), lead, photo, photoAlt };
}
