import { useState } from 'react';
import Tabs from '../ui/Tabs.jsx';
import Icon from '../ui/Icon.jsx';
import { SelectControl } from '../ui/TokenControls.jsx';
import { spacingFields } from '../../shared/widgetDisplay.js';
import Field from './Field.jsx';
import styles from './PartEditor.module.css';
import FooterSettings from '../components/FooterSettings.jsx';
import { LEGAL_DOCUMENT_PART } from '../../shared/legalDocuments.mjs';
import Switch from '../ui/Switch.jsx';
import MenuItemsField from './MenuItemsField.jsx';
import { MENU_PART, PAGE_MENU_ANCHOR, pageMenuAnchorLabel, supportsPageMenuAnchor } from '../../shared/pageMenu.mjs';
import { changePageMenuAnchor } from '../../shared/partModel.js';
import { blockIcon } from './blockIcons.mjs';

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
        .filter(([, metadata]) => partContract && metadata.contract === partContract)
        .map(([value, metadata]) => ({ value, label: metadata.title }));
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
            pages={pages}
            onChange={(value) => onViewPropChange(name, value)}
        />;
    }

    return (
        <section className={styles.editor}>
            <h3>{title}</h3>
            {!propsOnly && <Tabs
                items={hasData ? [{ label: 'Данные', icon: 'listBullet' }, { label: 'Виджет', icon: 'puzzle' }] : [{ label: 'Виджет', icon: 'puzzle' }]}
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
                    <div className={styles.viewField}>
                        <span>Виджет</span>
                        <SelectControl
                            label="Виджет"
                            value={view.name}
                            onChange={onViewChange}
                            options={compatibleWidgets}
                            renderOption={({ value, label }) => (
                                <span className={styles.widgetOption}>
                                    <Icon name={blockIcon(value)} size={18} />
                                    <span>{label}</span>
                                </span>
                            )}
                        />
                    </div>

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
