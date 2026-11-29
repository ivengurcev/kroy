import { Select } from '../ui/NativeControls.jsx';
import { useState } from 'react';
import Tabs from '../ui/Tabs.jsx';
import { spacingFields } from '../../shared/widgetDisplay.js';
import Field from './Field.jsx';
import styles from './PartEditor.module.css';
import FooterSettings, { PageNavigationField } from '../components/FooterSettings.jsx';
import { LEGAL_DOCUMENT_PART } from '../../shared/legalDocuments.mjs';
import Switch from '../ui/Switch.jsx';
import MenuItemsField from './MenuItemsField.jsx';
import { MENU_PART, PAGE_MENU_ANCHOR, pageMenuAnchorLabel, supportsPageMenuAnchor } from '../../shared/pageMenu.mjs';
import { changePageMenuAnchor } from '../../shared/partModel.js';

export default function PartEditor({
    title,
    props,
    fields,
    partContract,
    view,
    widgetMetadata,
    catalog,
    reviews,
    materialSections,
    onPropChange,
    onViewChange,
    onViewPropChange,
    part,
    partMetadata,
    pages = [],
    propsOnly = false,
    onPropsChange,
    legalDocumentActions,
}) {
    const compatibleWidgets = Object.entries(widgetMetadata)
        .filter(([, metadata]) => partContract && metadata.contract === partContract);
    const canAnchor = supportsPageMenuAnchor(partMetadata);
    const anchor = props[PAGE_MENU_ANCHOR];
    const hasData = canAnchor || Object.keys(fields).length > 0;
    const [activeTab, setActiveTab] = useState(0);
    const widgetTab = !propsOnly && (!hasData || activeTab === 1);
    const widgetFields = widgetMetadata[view.name]?.fields ?? {};
    const specificFields = Object.entries(widgetFields).filter(([name]) => name !== 'heightMode');
    function viewField(name, schema) {
        return <Field
            key={name}
            name={name}
            schema={schema}
            value={view.props[name] ?? schema.default}
            catalog={catalog}
            reviews={reviews}
            materialSections={materialSections}
            onChange={(value) => onViewPropChange(name, value)}
        />;
    }

    return (
        <section className={styles.editor}>
            <h3>{title}</h3>
            {!propsOnly && <Tabs
                items={hasData ? [{ label: 'Данные' }, { label: 'Виджет' }] : [{ label: 'Виджет' }]}
                activeIndex={hasData ? activeTab : 0}
                ariaLabel="Настройки запчасти"
                onSelect={setActiveTab}
            />}

            <div className={styles.section} hidden={widgetTab}>
                {canAnchor && <Switch label="Показывать в меню страницы" checked={anchor?.enabled === true}
                    onChange={(event) => onPropChange(PAGE_MENU_ANCHOR, changePageMenuAnchor(anchor, event.target.checked))} />}
                {canAnchor && anchor?.enabled === true && <Field
                    name="pageMenuAnchorLabel"
                    schema={{ type: 'input', label: 'Название пункта меню' }}
                    value={anchor.label ?? ''}
                    placeholder={pageMenuAnchorLabel(props, partMetadata)}
                    onChange={(label) => onPropChange(PAGE_MENU_ANCHOR, { ...anchor, label })}
                />}
                {part === '@kroy/footer' ? <FooterSettings pages={pages} value={props} onChange={onPropsChange} legalDocumentActions={legalDocumentActions} /> : Object.entries(fields).map(([name, schema]) => (
                    part === MENU_PART && name === 'items'
                        ? <MenuItemsField key={name} pages={pages} value={props[name]} onChange={(value) => onPropChange(name, value)} />
                        :
                    part === '@kroy/header' && name === 'navigation'
                        ? <PageNavigationField key={name} pages={pages} value={props[name]} onChange={(value) => onPropChange(name, value)} />
                        :
                    <Field
                        key={name}
                        name={name}
                        schema={schema}
                        value={props[name]}
                        catalog={catalog}
                        reviews={reviews}
                        materialSections={materialSections}
                        richTextVariant={part === LEGAL_DOCUMENT_PART ? 'full' : 'compact'}
                        onChange={(value) => onPropChange(name, value)}
                    />
                ))}
            </div>

            {!propsOnly && compatibleWidgets.length > 0 && (
                <div className={styles.section} hidden={!widgetTab}>
                    <label className={styles.viewField}>
                        Виджет
                        <Select value={view.name} onChange={(event) => onViewChange(event.target.value)}>
                            {compatibleWidgets.map(([name, metadata]) => (
                                <option value={name} key={name}>{metadata.title}</option>
                            ))}
                        </Select>
                    </label>

                    <div className={styles.section}>
                        <h4>Размеры и отступы</h4>
                        {widgetFields.heightMode && viewField('heightMode', widgetFields.heightMode)}
                        {Object.entries(spacingFields).map(([name, schema]) => viewField(name, schema))}
                    </div>
                    {specificFields.length > 0 && <div className={styles.section}>
                        <h4>Параметры виджета</h4>
                        {specificFields.map(([name, schema]) => viewField(name, schema))}
                    </div>}
                </div>
            )}
        </section>
    );
}
