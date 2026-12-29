export function createClientPageRegistry(pages) {
    return Object.fromEntries(
        pages
            .filter(({ record }) => record === undefined)
            .map(({ path, title, content, materials, materialSectionId, meta, theme, templateIndex, renderMode }) => [path, {
                path, title, content, ...(meta ? { meta } : {}),
                ...(templateIndex !== undefined ? { templateIndex } : {}),
                ...(theme ? { theme } : {}),
                ...(materials ? { materials } : {}),
                ...(materialSectionId ? { materialSectionId } : {}),
                ...(renderMode === 'dynamic' ? { renderMode } : {}),
            }]),
    );
}

export function serializePagePayload(page) {
    return JSON.stringify(page).replaceAll('<', '\\u003c');
}
