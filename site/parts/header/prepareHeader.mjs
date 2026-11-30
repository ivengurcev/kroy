import { contactPhoneHref } from '../../../shared/contactLinks.mjs';
import { normalizeImageSource } from '../../../shared/imageSource.mjs';
import { HEADER_MINIMAL_WIDGET, resolveMenuItems } from '../../../shared/pageMenu.mjs';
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
 */
export default function prepareHeader({ props, view, context, contacts = {} }) {
    const text = (value) => typeof value === 'string' ? value.trim() : '';
    const title = text(props.title);
    const logo = normalizeImageSource(props.logo);
    if (view?.name === HEADER_MINIMAL_WIDGET) {
        const { resolvedItems, actionLabel, actionHref } = view.props;
        const label = text(actionLabel);
        const href = normalizeHref(text(actionHref), { allowContactLinks: true });
        return {
            title,
            logo,
            items: resolveMenuItems(resolvedItems, context.pageMenu?.anchors),
            action: label && href ? { label, href } : null,
        };
    }
    const { address, hours, phone } = contacts;
    return {
        title: title || context.siteName,
        logo,
        description: text(props.description),
        address: text(address),
        hours: text(hours),
        phone: text(phone),
        phoneHref: contactPhoneHref(phone),
    };
}
