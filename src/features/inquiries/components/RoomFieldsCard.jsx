import CheckboxGroup from './CheckboxGroup.jsx';
import { availableFieldOptions } from '../domain/fieldDependencies.js';
import { isDependencyUnavailable } from '../domain/dependentRequiredness.js';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import RoomFieldSelect from './RoomFieldSelect.jsx';

const fieldBase = 'inquiry-input-surface h-[34px] w-full rounded-lg px-3 text-[12px] font-semibold shadow-[0_2px_8px_rgba(37,99,235,0.04)] outline-none transition placeholder:text-[var(--color-text-muted)] focus:border-blue-500';
const LABEL_ROOM_FIELDS = 'שדות חדר';
const LABEL_ENVIRONMENT = 'סביבה';
const LABEL_SUB_ENVIRONMENT = 'תת-סביבה';
const LABEL_ROOM = 'חדר';
const LABEL_REQUIRED = 'שדות חובה';
const LABEL_TREATMENT_MODE = 'אופן טיפול בפנייה';
const LABEL_LOCATION = 'מיקום';
const PLACEHOLDER_ENTER_TREATMENT = 'הכנס/י אופן טיפול';
const PLACEHOLDER_ENTER_LOCATION = 'הכנס/י מיקום';
const LABEL_SELECT_PREFIX = 'בחר';

// Settings previews retain their existing native control. The room card opts
// into the scoped desktop listbox without changing the shared field renderer.
const RoomSelect = ({ displayValue, className = '', children, ...props }) => (
    <div className="inquiry-room-select-control">
        <select {...props} title={displayValue} className={`inquiry-input-surface inquiry-room-select ${className}`}>
            {children}
        </select>
        <span className="inquiry-room-select-value" aria-hidden="true">{displayValue}</span>
    </div>
);

const HierarchySelect = ({ value, onChange, disabled, options, prefix }) => {
    const id = useId();
    const selectedOption = options.find((option) => option.id === value);
    const selectedLabel = selectedOption?.name || `${LABEL_SELECT_PREFIX} ${prefix}`;

    return (
        <div className="inquiry-room-hierarchy__field">
            <label htmlFor={id} className="inquiry-room-hierarchy__label">{prefix}</label>
            <div className="inquiry-room-hierarchy__control">
                <RoomFieldSelect
                    id={id}
                    value={value}
                    onChange={onChange}
                    disabled={disabled}
                    displayValue={selectedLabel}
                    aria-label={prefix}
                    className="inquiry-room-hierarchy__select"
                >
                    {!selectedOption && <option value="">{`${LABEL_SELECT_PREFIX} ${prefix}`}</option>}
                    {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                </RoomFieldSelect>
            </div>
        </div>
    );
};

const FieldLabel = ({ children, required, htmlFor }) => (
    <label htmlFor={htmlFor} className="inquiry-room-field__label mb-1 block text-right text-[12px] font-black inquiry-primary-text">{children} {required && <span className="text-[var(--color-danger-text)]">*</span>}</label>
);

const TextInput = ({ label, required, ...props }) => (
    <div className="inquiry-room-field min-w-0">
        <FieldLabel htmlFor={props.id} required={required}>{label}</FieldLabel>
        <input {...props} className={`${fieldBase} text-right`} />
    </div>
);

export const DynamicField = ({ field, value, onChange, values, fieldsById, enhancedSelect = false }) => {
    const controlId = useId();
    const parentField = field.parentId ? fieldsById.get(field.parentId) : null;
    const parentValue = field.parentId ? values[field.parentId] : '';
    const availableOptions = availableFieldOptions(field, values);
    const disabledByDependency = isDependencyUnavailable(field, values);
    const required = field.required && !disabledByDependency;
    const placeholder = disabledByDependency
        ? (!parentField ? 'השדה המשפיע אינו זמין' : parentValue && (!Array.isArray(parentValue) || parentValue.length)
            ? 'השדה אינו חל על הבחירה הנוכחית' : `בחר/י קודם ${parentField.name}`)
        : (field.placeholder || field.name);
    const commonProps = {
        id: controlId,
        value: value ?? '',
        'aria-label': field.name,
        onChange: (event) => onChange(field.id, event.target.value),
        placeholder,
        disabled: disabledByDependency
    };

    if (field.type === 'checkboxes') return <CheckboxGroup field={field} value={value} onChange={next=>onChange(field.id,next)} />;
    if (field.type === 'time') return <TextInput id={controlId} label={field.name} aria-label={field.name} type="time" step="60" dir="ltr" required={field.required} value={value ?? ''} onChange={event=>onChange(field.id,event.target.value)} />;
    if (field.type === 'link') {
        const config = field.linkConfig || {};
        const href = config.url || '';
        const external = config.targetType !== 'internal';
        const content = (
            <>
                {config.displayStyle !== 'text' && <Icon name="link" className="h-4 w-4" />}
                <span>{config.label || field.name}</span>
            </>
        );
        return (
            <div className="min-w-0">
                <FieldLabel required={required}>{field.name}</FieldLabel>
                {href ? (
                    <a href={href} target={external && config.openInNewTab !== false ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined} className="inquiry-control inline-flex min-h-[36px] w-full items-center justify-center gap-2 rounded-lg px-3 text-[12px] font-black text-[var(--color-primary)]">
                        {content}
                    </a>
                ) : (
                    <div className="inquiry-input-surface flex min-h-[36px] items-center justify-center rounded-lg px-3 text-[12px] font-bold inquiry-muted-text">קישור לא הוגדר</div>
                )}
                {config.description && <p className="mt-1 text-right text-[11px] font-semibold inquiry-muted-text">{config.description}</p>}
            </div>
        );
    }

    if (field.type === 'select') {
        const SelectControl = enhancedSelect ? RoomFieldSelect : RoomSelect;
        return (
            <div className="inquiry-room-field min-w-0">
                <FieldLabel htmlFor={controlId} required={required}>{field.name}</FieldLabel>
                <SelectControl {...commonProps} aria-required={required} displayValue={value || placeholder} className={`${fieldBase} appearance-none text-right disabled:cursor-not-allowed disabled:opacity-60`}>
                    <option value="">{placeholder}</option>
                    {availableOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                </SelectControl>
            </div>
        );
    }

    if (field.type === 'multiselect') {
        const selectedValues = Array.isArray(value) ? value : String(value || '').split(',').map((item) => item.trim()).filter(Boolean);
        const toggle = (option) => {
            const next = selectedValues.includes(option) ? selectedValues.filter((item) => item !== option) : [...selectedValues, option];
            onChange(field.id, next);
        };
        return (
            <div className="min-w-0">
                <FieldLabel required={required}>{field.name}</FieldLabel>
                <div className="inquiry-input-surface min-h-[42px] rounded-lg px-2 py-2">
                    {disabledByDependency ? <div className="px-1 text-right text-[12px] font-bold inquiry-muted-text">{placeholder}</div> : (
                        <div className="flex flex-wrap gap-1.5">
                            {availableOptions.map((option) => <button key={option} type="button" onClick={() => toggle(option)} className={`rounded-md border px-2 py-1 text-[11px] font-black ${selectedValues.includes(option) ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-[var(--color-border-strong)] inquiry-secondary-text'}`}>{option}</button>)}
                        </div>
                    )}
                </div>
            </div>
        );
    }

    if (field.type === 'longtext') {
        return (
            <div className="inquiry-room-field min-w-0">
                <FieldLabel htmlFor={controlId} required={required}>{field.name}</FieldLabel>
                <textarea {...commonProps} className="inquiry-input-surface min-h-[96px] w-full resize-y rounded-lg px-3 py-2 text-right text-[12px] font-semibold outline-none focus:border-blue-500 disabled:cursor-not-allowed disabled:opacity-60" />
            </div>
        );
    }

    return (
        <div className="inquiry-room-field min-w-0">
            <FieldLabel htmlFor={controlId} required={required}>{field.name}</FieldLabel>
            <div className="relative">
                <input {...commonProps} type={field.type === 'date' ? 'date' : field.type === 'phone' ? 'tel' : 'text'} className={`${fieldBase} pl-9 text-right disabled:cursor-not-allowed disabled:opacity-60`} />
                <Icon name={field.type === 'date' ? 'calendar' : field.type === 'phone' ? 'phone' : 'filePlus'} className="absolute left-3 top-2.5 h-4 w-4 inquiry-muted-text" />
            </div>
        </div>
    );
};
const RoomFieldsCard = ({
    fields,
    dynamicFields = [],
    setField,
    environments,
    selectedEnvironment,
    selectedSubEnvironment,
    environmentId,
    setEnvironmentId,
    subEnvironmentId,
    setSubEnvironmentId,
    roomId,
    setRoomId,
    requiredDone,
    requiredTotal,
    assignmentEnabled = true,
    assignedUsersSummary = ''
}) => {
    const cardId = useId();
    const cardRef = useRef(null);
    const [columnCount, setColumnCount] = useState(1);
    const dynamicFieldById = useMemo(() => new Map(dynamicFields.map((field) => [field.id, field])), [dynamicFields]);

    useEffect(() => {
        const card = cardRef.current;
        const flow = card.querySelector('.inquiry-room-fields');
        // Container queries remain the single source of responsive breakpoints.
        const syncColumns = () => setColumnCount(Number(getComputedStyle(flow).getPropertyValue('--inquiry-room-column-count')) || 1);
        syncColumns();
        const observer = new ResizeObserver(syncColumns);
        observer.observe(card);
        return () => observer.disconnect();
    }, []);

    const fieldNodes = useMemo(() => {
        const nodes = [
            {
                id: 'treatmentMode',
                type: 'text',
                element: (
                    <div key="treatmentMode" className="inquiry-room-field min-w-0">
                        <FieldLabel htmlFor={`${cardId}-treatment`}>{LABEL_TREATMENT_MODE}</FieldLabel>
                        <div className="relative">
                            <input id={`${cardId}-treatment`} value={fields.treatmentMode} onChange={(event) => setField('treatmentMode', event.target.value)} className={`${fieldBase} pl-9 text-right`} placeholder={PLACEHOLDER_ENTER_TREATMENT} />
                            <Icon name="calendar" className="absolute left-3 top-2.5 h-4 w-4 inquiry-muted-text" />
                        </div>
                    </div>
                )
            },
            {
                id: 'location',
                type: 'text',
                element: (
                    <div key="location" className="inquiry-room-field min-w-0">
                        <FieldLabel htmlFor={`${cardId}-location`}>{LABEL_LOCATION}</FieldLabel>
                        <div className="relative">
                            <input id={`${cardId}-location`} value={fields.location} onChange={(event) => setField('location', event.target.value)} className={`${fieldBase} pl-9 text-right`} placeholder={PLACEHOLDER_ENTER_LOCATION} />
                            <Icon name="location" className="absolute left-3 top-2.5 h-4 w-4 inquiry-muted-text" />
                        </div>
                    </div>
                )
            }
        ];

        dynamicFields.forEach((field) => {
            nodes.push({
                id: field.id,
                type: field.type,
                element: <DynamicField key={field.id} field={field} value={fields[field.id]} onChange={setField} values={fields} fieldsById={dynamicFieldById} enhancedSelect />
            });
        });

        return nodes;
    }, [cardId, assignedUsersSummary, assignmentEnabled, dynamicFieldById, dynamicFields, fields, setField]);

    // Contiguous, evenly sized groups preserve DOM/Tab order from top-right
    // downward, then left. Placement never depends on live field heights or
    // answers, so resizing, validation and dependency updates stay local.
    const columns = useMemo(() => {
        const size = Math.floor(fieldNodes.length / columnCount);
        const remainder = fieldNodes.length % columnCount;
        return Array.from({ length: columnCount }, (_, index) => {
            const start = index * size + Math.min(index, remainder);
            return fieldNodes.slice(start, start + size + (index < remainder ? 1 : 0));
        });
    }, [fieldNodes, columnCount]);

    return (
        <section ref={cardRef} className="inquiry-panel inquiry-room-card flex h-full min-h-0 min-w-0 basis-[64%] flex-col overflow-hidden rounded-2xl p-4" dir="rtl">
            <div className="inquiry-room-card__header">
                <div className="flex min-w-0 items-center gap-2">
                    <span className="h-4 w-1.5 rounded-full bg-slate-400" />
                    <h2 className="inquiry-room-card__title">{LABEL_ROOM_FIELDS}</h2>
                </div>
                <div className="inquiry-room-hierarchy" role="group" aria-label="בחירת סביבה וחדר">
                    <HierarchySelect prefix={LABEL_ENVIRONMENT} value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)} options={environments} />
                    <HierarchySelect prefix={LABEL_SUB_ENVIRONMENT} value={subEnvironmentId} onChange={(event) => setSubEnvironmentId(event.target.value)} options={selectedEnvironment?.subEnvironments ?? []} disabled={!selectedEnvironment?.subEnvironments?.length} />
                    <HierarchySelect prefix={LABEL_ROOM} value={roomId} onChange={(event) => setRoomId(event.target.value)} options={selectedSubEnvironment?.rooms ?? []} disabled={!selectedSubEnvironment?.rooms?.length} />
                </div>
                <div className="inquiry-room-card__required">
                    <span>{LABEL_REQUIRED}</span>
                    <span dir="ltr">{requiredDone}{requiredTotal != null && ` / ${requiredTotal}`}</span>
                </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-1 pt-3">
                <div className="inquiry-room-fields">
                    {columns.map((column, index) => (
                        <div key={index} className="inquiry-room-fields__column">
                            {column.map((item) => (
                                <div key={item.id} className="inquiry-room-fields__item" data-field-id={item.id} data-field-type={item.type}>
                                    {item.element}
                                </div>
                            ))}
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
};

export default RoomFieldsCard;
