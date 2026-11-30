import { normalizeImageSource } from '../../../shared/imageSource.mjs';
import { socialType } from '../../../shared/socialLinks.mjs';
import { normalizeRichText } from '../../../shared/richText.mjs';
import { normalizeHref } from '../../../shared/safeHref.mjs';

function prepareAction(label, href) {
    const text = typeof label === 'string' ? label.trim() : '';
    const link = normalizeHref(typeof href === 'string' ? href.trim() : '');
    return text && link ? { label: text, href: link } : null;
}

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
 * @param {string} [props.primaryLabel] - Текст основной кнопки
 * @param {string} [props.primaryHref] - Ссылка основной кнопки
 * @param {string} [props.secondaryLabel] - Текст дополнительной кнопки
 * @param {string} [props.secondaryHref] - Ссылка дополнительной кнопки
 * @param {{icon: string, text: string}[]} [props.features] - Тезисы
 * @param {string} props.captionTitle - Заголовок плашки
 * @param {string} props.description - Текст плашки
 * @param {string} props.photo - Фотография
 *
 * @kroy eyebrow widget=input
 * @kroy title widget=textarea
 * @kroy subtitle widget=textarea
 * @kroy lead widget=richtext
 * @kroy features.icon widget=image format=media maxWidth=512 label=Иконка
 * @kroy features.text widget=richtext label=Текст
 * @kroy captionTitle widget=input
 * @kroy description widget=richtext
 * @kroy photo widget=image aspectRatio=3:4 maxWidth=1600
 */
export default function prepareHero({ props, contacts }) {
    const { eyebrow = '', title = '', captionTitle = '', photo = '', subtitle = '' } = props;
    const description = normalizeRichText(props.description);
    const lead = normalizeRichText(props.lead);
    const features = Array.isArray(props.features)
        ? props.features.map((feature) => ({
            icon: normalizeImageSource(feature?.icon),
            text: normalizeRichText(feature?.text),
        })).filter(({ text }) => text)
        : [];
    const socials = Array.isArray(contacts?.socials)
        ? contacts.socials.map((social) => ({
            type: socialType(social),
            name: typeof social.name === 'string' ? social.name.trim() : '',
            link: typeof social.link === 'string' ? social.link.trim() : '',
        })).filter(({ name, link }) => name && link)
        : [];
    const primaryAction = prepareAction(props.primaryLabel, props.primaryHref);
    const secondaryAction = prepareAction(props.secondaryLabel, props.secondaryHref);
    return { eyebrow, title, captionTitle, description, photo, socials, subtitle, lead, features, primaryAction, secondaryAction };
}
