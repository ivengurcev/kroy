import { isPlainObject, validateContent } from './pageContent.mjs';
import { LEGAL_CONTENT_ERROR, LEGAL_DOCUMENT_PART, isDocumentText } from './legalDocuments.mjs';
import { HEADER_MINIMAL_WIDGET, isPageMenuAnchor, MENU_PART, menuPages, PAGE_MENU_ANCHOR, projectMenu, projectMenuItems, validMenuItems } from './pageMenu.mjs';
import { migrateHeroBlock } from './heroBlock.mjs';
import { CUSTOMER_ORDERS_PART, MY_ORDERS_KEY } from './systemPages.mjs';

export const FOOTER_PART = '@kroy/footer';

export function resolvePageTemplate(page, defaultTemplateId, templates) {
    const main = templates.find(({ isMain }) => isMain);
    if (!main) throw new Error('Основной шаблон сайта не найден.');

    switch (page.templateMode ?? 'inherit') {
        case 'none':
            return null;
        case 'inherit':
        case 'template': {
            const id = page.templateMode === 'template' ? page.templateId : defaultTemplateId ?? main.id;
            const template = templates.find((candidate) => candidate.id === id);
            if (!template) throw new Error('Выбранный шаблон страницы не найден.');
            return template;
        }
        default:
            throw new Error('Неизвестный режим выбора шаблона страницы.');
    }
}

function hasValidSlot(content, slotIndex) {
    return Array.isArray(content) && Number.isInteger(slotIndex)
        && slotIndex >= 0 && slotIndex <= content.length;
}

export function splitTemplateContent({ content, slotIndex }) {
    if (!hasValidSlot(content, slotIndex)) throw new Error('Некорректная позиция содержимого страницы.');
    return { before: content.slice(0, slotIndex), after: content.slice(slotIndex) };
}

export function projectPageBlock(block, menuPagesById) {
    if (block.part === '@kroy/hero') {
        const migrated = migrateHeroBlock(block);
        if (!migrated.view?.props || !Object.hasOwn(migrated.view.props, 'legacyHeroOptions')) return migrated;
        const { legacyHeroOptions, ...props } = migrated.view.props;
        return { ...migrated, view: { ...migrated.view, props } };
    }
    if (block.part !== '@kroy/header') return projectMenu(block, menuPagesById);
    const { navigation, ctaHref, ...props } = block.props;
    if (block.view?.name === HEADER_MINIMAL_WIDGET) {
        const { items, ...options } = block.view.props;
        const resolvedItems = projectMenuItems(items, menuPagesById);
        return { ...block, props, view: { ...block.view, props: { ...options, resolvedItems } } };
    }
    return { ...block, props };
}

export function projectPageLayouts(pages, defaultId, templates, linkPages) {
    const pagesById = new Map(menuPages(linkPages).map((page) => [page.id, page]));
    const project = (content) => content.map((block) => projectPageBlock(block, pagesById));
    const layouts = [];
    const indexes = new Map();
    const rendered = pages.map(({ templateMode, templateId, ...page }) => {
        const template = resolvePageTemplate({ templateMode, templateId }, defaultId, templates);
        const result = { ...page, content: project(page.content) };
        if (!template) return result;
        const { before, after } = splitTemplateContent(template);
        if (!before.length && !after.length) return result;
        if (!indexes.has(template.id)) {
            indexes.set(template.id, layouts.length);
            layouts.push({ before: project(before), after: project(after) });
        }
        return { ...result, templateIndex: indexes.get(template.id) };
    });
    return { pages: rendered, templates: layouts };
}

export function validateDocumentContent(content, parts, widgets, options) {
    const errors = validateContent(content, parts, widgets, options);
    if (!Array.isArray(content)) return errors;
    if (!options?.deferSystemPartCheck) errors.push(...validateSystemPageContent(content, options?.systemKey));

    if (options?.isLegalDocument && !content.some((block) => block?.part === LEGAL_DOCUMENT_PART)) {
        errors.push({ path: 'content', code: 'invalid_legal_document', message: LEGAL_CONTENT_ERROR });
    }
    for (const [index, block] of content.entries()) {
        if (block?.part === FOOTER_PART) {
            errors.push({
                path: `content[${index}].part`,
                code: 'global_footer',
                message: 'Глобальный футер нельзя добавлять в содержимое страницы или шаблона.',
            });
        }
        if (!isPlainObject(block?.props)) continue;
        // A legacy block can retain valid anchor settings after losing anchor support.
        if (Object.hasOwn(block.props, PAGE_MENU_ANCHOR)
            && !isPageMenuAnchor(block.props[PAGE_MENU_ANCHOR])) {
            errors.push({ path: `content[${index}].props.${PAGE_MENU_ANCHOR}`, code: 'invalid_format', message: 'Некорректные настройки якоря меню страницы.' });
        }
        if (block.part === MENU_PART && !validMenuItems(block.props.items)) {
            errors.push({ path: `content[${index}].props.items`, code: 'invalid_format', message: 'Проверьте ссылки и оставьте один пункт «Меню страницы».' });
        }
        if (block.part === '@kroy/header' && block.view?.name === HEADER_MINIMAL_WIDGET
            && isPlainObject(block.view.props) && Object.hasOwn(block.view.props, 'items')
            && !validMenuItems(block.view.props.items)) {
            errors.push({ path: `content[${index}].view.props.items`, code: 'invalid_format', message: 'Проверьте ссылки и оставьте один пункт «Меню страницы».' });
        }
        if (block.part === LEGAL_DOCUMENT_PART
            && (Object.keys(block.props).some((key) => key !== 'content' && key !== PAGE_MENU_ANCHOR) || !isDocumentText(block.props.content))) {
            errors.push({ path: `content[${index}].props.content`, code: 'invalid_lexical', message: 'Проверьте формат текста документа.' });
        }
    }
    return errors;
}

export function validateSystemPageContent(content, systemKey) {
    const ordersParts = content.filter((block) => block?.part === CUSTOMER_ORDERS_PART).length;
    const myOrders = systemKey === MY_ORDERS_KEY;
    return ordersParts === Number(myOrders) ? [] : [{
        path: 'content', code: 'system_part', message: myOrders
            ? 'На странице «Мои заказы» должен быть ровно один блок заказов.'
            : 'Блок заказов доступен только на системной странице «Мои заказы».',
    }];
}

export function validateTemplateContent({ content, slotIndex }, parts, widgets, options) {
    const errors = validateDocumentContent(content, parts, widgets, options);
    if (Array.isArray(content) && !hasValidSlot(content, slotIndex)) {
        errors.push({
            path: 'slotIndex',
            code: 'invalid_slot',
            message: 'Укажите позицию содержимого страницы между блоками шаблона.',
        });
    }
    return errors;
}
