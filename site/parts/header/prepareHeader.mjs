import { contactPhoneHref } from '../../../shared/contactLinks.mjs';
import { normalizeImageSource } from '../../../shared/imageSource.mjs';

/**
 * @kroy-title Шапка сайта
 * @kroy-contract header
 * @kroy-default-widget @kroy/header
 * @param {object} props
 * @param {string} [props.title] - Название
 * @param {string} [props.logo] - Логотип
 * @kroy logo widget=image format=media maxWidth=512
 * @param {string} [props.description] - Краткое описание
 * @param {string} [props.ctaLabel] - Текст кнопки связи
 */
export default function prepareHeader({ props, context, contacts = {} }) {
    const text = (value) => typeof value === 'string' ? value.trim() : '';
    const { address, hours, phone } = contacts;
    return {
        title: text(props.title) || context.siteName,
        logo: normalizeImageSource(props.logo),
        description: text(props.description),
        ctaLabel: text(props.ctaLabel),
        address: text(address),
        hours: text(hours),
        phone: text(phone),
        phoneHref: contactPhoneHref(phone),
    };
}
