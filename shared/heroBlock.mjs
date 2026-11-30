import { isPlainObject } from './pageContent.mjs';

const photoFields = ['photo', 'captionTitle', 'description'];
const actionFields = ['primaryLabel', 'primaryHref', 'secondaryLabel', 'secondaryHref'];
const fieldsByWidget = {
    '@kroy/hero': photoFields,
    '@kroy/hero-editorial': [...photoFields, 'features'],
    '@kroy/hero-text': actionFields,
};
const legacyFields = [...photoFields, 'features', ...actionFields];

export function restoreHeroWidgetOptions(name, options, legacy) {
    if (!isPlainObject(legacy) || !Object.hasOwn(fieldsByWidget, name)) return options;
    const fields = fieldsByWidget[name];

    const nextOptions = { ...options };
    if (name === '@kroy/hero-text') {
        if (!Object.hasOwn(options, 'actions')) {
            const actions = [
                { label: legacy.primaryLabel, href: legacy.primaryHref, variant: 'primary' },
                { label: legacy.secondaryLabel, href: legacy.secondaryHref, variant: 'secondary' },
            ].map(({ label, href, variant }) => ({
                label: typeof label === 'string' ? label : '',
                href: typeof href === 'string' ? href : '',
                variant,
            })).filter(({ label, href }) => label || href);
            if (actions.length) nextOptions.actions = actions;
        }
    } else {
        for (const field of fields) {
            if (Object.hasOwn(legacy, field) && !Object.hasOwn(options, field)) nextOptions[field] = legacy[field];
        }
    }

    // Old blocks could contain values for a widget other than the selected one.
    const remaining = Object.fromEntries(legacyFields.filter((field) => {
        const value = legacy[field];
        return !fields.includes(field) && value != null && value !== '' && (!Array.isArray(value) || value.length > 0);
    }).map((field) => [field, legacy[field]]));
    if (Object.keys(remaining).length) nextOptions.legacyHeroOptions = remaining;
    else delete nextOptions.legacyHeroOptions;
    return nextOptions;
}

export function migrateHeroBlock(block) {
    if (block.part !== '@kroy/hero' || !isPlainObject(block.props) || !isPlainObject(block.view?.props)) return block;
    const { name, props: options } = block.view;
    if (!Object.hasOwn(fieldsByWidget, name) || !legacyFields.some((field) => Object.hasOwn(block.props, field))) return block;

    const props = { ...block.props };
    const legacy = { ...options.legacyHeroOptions };
    for (const field of legacyFields) {
        if (!Object.hasOwn(props, field)) continue;
        if (!Object.hasOwn(legacy, field)) legacy[field] = props[field];
        delete props[field];
    }

    const nextOptions = restoreHeroWidgetOptions(name, options, legacy);
    return { ...block, props, view: { ...block.view, props: nextOptions } };
}
