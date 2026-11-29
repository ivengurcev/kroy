import { contactPhoneHref } from '../../../shared/contactLinks.mjs';
import { normalizeImageSource } from '../../../shared/imageSource.mjs';
import { normalizeHref } from '../../../shared/safeHref.mjs';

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
 * @param {string} [props.ctaHref] - Ссылка кнопки связи
 * @param {{pageId: string}[]} [props.navigation] - Навигация
 */
export default function prepareHeader({ props, context, contacts = {} }) {
    const text = (value) => typeof value === 'string' ? value.trim() : '';
    const { address, hours, phone, latitude, longitude } = contacts;
    const hasLocation = latitude != null && longitude != null
        && Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude));
    return {
        title: text(props.title) || context.siteName,
        logo: normalizeImageSource(props.logo),
        description: text(props.description),
        ctaLabel: text(props.ctaLabel),
        ctaHref: normalizeHref(text(props.ctaHref)),
        address: text(address),
        hours: text(hours),
        phone: text(phone),
        phoneHref: contactPhoneHref(phone),
        locationHref: hasLocation ? `https://yandex.ru/maps/?rtext=~${Number(latitude)},${Number(longitude)}&rtt=auto` : '',
        navigation: (props.navigation ?? []).filter(({ href }) => href),
    };
}
