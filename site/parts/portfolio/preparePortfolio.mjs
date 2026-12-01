import { normalizeImageSource } from '../../../shared/imageSource.mjs';
import { normalizeHref } from '../../../shared/safeHref.mjs';

/**
 * @kroy-title Портфолио
 * @kroy-category Контент
 * @kroy-anchor
 * @kroy-contract portfolio
 * @kroy-default-widget @kroy/portfolio
 *
 * @param {object} props
 * @param {{image: string, title: string, description: string, href: string}[]} [props.projects] - Проекты
 *
 * @kroy projects itemLabel=проект
 * @kroy projects.image widget=image format=media crop=false label=Изображение
 * @kroy projects.title label=Название
 * @kroy projects.description widget=textarea label=Описание
 * @kroy projects.href label="Ссылка (необязательно)"
 */
export default function preparePortfolio({ props = {} }) {
    const text = (value) => typeof value === 'string' ? value.trim() : '';
    const projects = Array.isArray(props.projects)
        ? props.projects.map((project) => ({
            image: normalizeImageSource(project?.image),
            title: text(project?.title),
            description: text(project?.description),
            href: normalizeHref(text(project?.href)),
        })).filter(({ image, title, description }) => image || title || description)
        : [];
    return { projects };
}
