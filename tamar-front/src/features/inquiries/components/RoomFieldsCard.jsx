import CheckboxGroup from './CheckboxGroup.jsx';
import { Link } from 'react-router-dom';
import { internalRouteTarget } from '../../../app/routing/tamarNavigation.js';
import { availableFieldOptions } from '../domain/fieldDependencies.js';
import { isDependencyUnavailable } from '../domain/dependentRequiredness.js';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import RoomFieldSelect from './RoomFieldSelect.jsx';

const fieldBase = 'inquiry-input-surface h-[34px] w-full rounded-lg px-3 text-[12px] font-semibold shadow-[0_2px_8px_rgba(37,99,235,0.04)] outline-none transition placeholder:text-[var(--color-text-muted)] focus:border-blue-500';
const LABEL_ROOM_FIELDS = 'שדות חדר';
const LABEL_REQUIRED = 'שדות חובה';
const LABEL_TREATMENT_MODE = 'אופן טיפול בפנייה';
const PLACEHOLDER_ENTER_TREATMENT = 'הכנס/י אופן טיפול';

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
    const textLimits = { minLength: field.minLength || undefined, maxLength: field.maxLength || undefined };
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
        const to = external ? null : internalRouteTarget(href);
        const LinkElement = to ? Link : 'a';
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
                    <LinkElement {...(to ? { to } : { href })} target={external && config.openInNewTab !== false ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined} className="inquiry-control inline-flex min-h-[36px] w-full items-center justify-center gap-2 rounded-lg px-3 text-[12px] font-black text-[var(--color-primary)]">
                        {content}
                    </LinkElement>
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
                <textarea {...commonProps} {...textLimits} className="inquiry-input-surface min-h-[96px] w-full resize-y rounded-lg px-3 py-2 text-right text-[12px] font-semibold outline-none focus:border-blue-500 disabled:cursor-not-allowed disabled:opacity-60" />
            </div>
        );
    }

    return (
        <div className="inquiry-room-field min-w-0">
            <FieldLabel htmlFor={controlId} required={required}>{field.name}</FieldLabel>
            <div className="relative">
                <input {...commonProps} {...(field.type === 'date' ? { min: field.minDate, max: field.maxDate } : textLimits)} type={field.type === 'date' ? 'date' : field.type === 'phone' ? 'tel' : 'text'} className={`${fieldBase} pl-9 text-right disabled:cursor-not-allowed disabled:opacity-60`} />
                <Icon name={field.type === 'date' ? 'calendar' : field.type === 'phone' ? 'phone' : 'filePlus'} className="absolute left-3 top-2.5 h-4 w-4 inquiry-muted-text" />
            </div>
        </div>
    );
};
const RoomFieldsCard = ({
    fields,
    dynamicFields = [],
    setField,
    destination,
    sending = false,
    pendingTarget,
    returningToCurrent,
    targetError,
    targetBlocked,
    destinationOpen,
    onOpenDestination,
    onReturnToCurrentRoom,
    publishing,
    requiredDone,
    requiredTotal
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
            }
        ];

        dynamicFields.forEach((field) => {
            nodes.push({
                id: field.id,
                type: field.type,
                width: field.width,
                element: <DynamicField key={field.id} field={field} value={fields[field.id]} onChange={setField} values={fields} fieldsById={dynamicFieldById} enhancedSelect />
            });
        });

        return nodes;
    }, [cardId, dynamicFieldById, dynamicFields, fields, setField]);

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

    const showReturnButton = Boolean(onOpenDestination && sending && !returningToCurrent);
    const destinationPath = [destination?.environment?.name, destination?.subEnvironment?.name, destination?.room?.name]
        .filter(Boolean).join(' / ');
    const customWidths = fieldNodes.some(item => ['רוחב מלא', 'שליש רוחב'].includes(item.width));
    const renderField = item => (
        <div key={item.id} className="inquiry-room-fields__item" data-field-id={item.id} data-field-type={item.type}
            data-field-width={item.width} data-learning-anchor={'room-field-'+item.id}>
            {item.element}
        </div>
    );

    return (
        <section ref={cardRef} className="inquiry-panel inquiry-room-card flex h-full min-h-0 min-w-0 basis-[64%] flex-col overflow-hidden rounded-2xl p-4" dir="rtl">
            <div className="inquiry-room-card__header" data-external={sending} data-has-return={showReturnButton}>
                <div className="inquiry-room-card__heading">
                    <span className="inquiry-room-card__accent" aria-hidden="true" />
                    <h2 className="inquiry-room-card__title">{LABEL_ROOM_FIELDS}</h2>
                </div>
                <div className="inquiry-room-destination__summary" data-learning-anchor="form-room"
                    title={sending ? destinationPath : undefined} aria-live="polite">
                    <Icon name={sending ? 'sendPaperPlane' : 'home'} className="h-4 w-4 shrink-0" />
                    <div className="inquiry-room-destination__text">
                        <div className="inquiry-room-destination__label">
                            {sending ? 'הפנייה עוברת לחדר אחר' : 'הפנייה עוברת לחדר הנוכחי'}
                        </div>
                        {sending && (
                            <div className="inquiry-room-destination__path">
                                <bdi title={destination?.environment?.name}>{destination?.environment?.name}</bdi>
                                <span aria-hidden="true">/</span>
                                <bdi title={destination?.subEnvironment?.name}>{destination?.subEnvironment?.name}</bdi>
                                <span aria-hidden="true">/</span>
                                <strong title={destination?.room?.name}><bdi>{destination?.room?.name}</bdi></strong>
                            </div>
                        )}
                    </div>
                </div>
                {onOpenDestination && (
                    <>
                        <button type="button" className="inquiry-control inquiry-room-destination__open" aria-haspopup="dialog"
                            aria-expanded={destinationOpen} disabled={publishing} onClick={onOpenDestination}>
                            <Icon name="sendPaperPlane" className="h-4 w-4 shrink-0" />
                            {sending ? 'שינוי חדר יעד' : 'שליחת פנייה לחדר אחר'}
                        </button>
                        {showReturnButton && <button type="button" className="inquiry-control inquiry-room-destination__return"
                            disabled={publishing} onClick={onReturnToCurrentRoom}>
                            חזרה לחדר הנוכחי
                            <Icon name="arrowLeft" className="h-4 w-4 shrink-0" />
                        </button>}
                    </>
                )}
                <div data-learning-anchor="form-required" className="inquiry-room-card__required">
                    <span>{LABEL_REQUIRED}</span>
                    <span dir="ltr">{targetBlocked ? '—' : `${requiredDone}${requiredTotal == null ? '' : ` / ${requiredTotal}`}`}</span>
                </div>
            </div>

            <div className="inquiry-room-card__body min-h-0 flex-1 overflow-y-auto px-1 pb-1 pt-3">
                {targetError && <p role="alert" className="inquiry-room-destination__error">{targetError}</p>}
                {pendingTarget && <p role="status" className="inquiry-room-destination__loading">
                    <span className="inquiry-room-destination__spinner" aria-hidden="true" />
                    טוען את הגדרות החדר <bdi>{pendingTarget.name}</bdi>
                </p>}
                <div className={`inquiry-room-fields${customWidths ? ' inquiry-room-fields--configured-widths' : ''}`} aria-busy={Boolean(pendingTarget)}>
                    {!targetBlocked && (customWidths ? fieldNodes.map(renderField) : columns.map((column, index) => (
                        <div key={index} className="inquiry-room-fields__column">{column.map(renderField)}</div>
                    )))}
                </div>
            </div>
        </section>
    );
};

export default RoomFieldsCard;
