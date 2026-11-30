import { socialType } from '../../../shared/socialLinks.mjs';
import { normalizeRichText } from '../../../shared/richText.mjs';

/**
 * @kroy-title Первый экран
 * @kroy-anchor
 * @kroy-contract hero
 * @kroy-default-widget @kroy/hero
 * @kroy-category Основное
 *
 * @param {object} props
 * @param {string} props.eyebrow - Надпись над заголовком
 * @param {string} props.title - Главный заголовок
 * @param {string} [props.subtitle] - Вторая строка заголовка
 * @param {string} [props.lead] - Вводный текст
 *
 * @kroy eyebrow widget=input
 * @kroy title widget=textarea
 * @kroy subtitle widget=textarea
 * @kroy lead widget=richtext
 */
export default function prepareHero({ props, contacts }) {
    const { eyebrow = '', title = '', subtitle = '' } = props;
    const lead = normalizeRichText(props.lead);
    const socials = Array.isArray(contacts?.socials)
        ? contacts.socials.map((social) => ({
            type: socialType(social),
            name: typeof social.name === 'string' ? social.name.trim() : '',
            link: typeof social.link === 'string' ? social.link.trim() : '',
        })).filter(({ name, link }) => name && link)
        : [];
    return { eyebrow, title, subtitle, lead, socials };
}
