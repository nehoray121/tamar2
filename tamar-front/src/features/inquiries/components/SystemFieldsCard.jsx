import React, { useMemo, useRef } from 'react';
import PersonalNumberSearchInput from '../../../components/ui/PersonalNumberSearchInput.jsx';
import CustomerContactLookup from '../../../components/ui/CustomerContactLookup.jsx';
import Icon from '../../../components/common/Icon.jsx';
import TicketNumberCopyButton from './TicketNumberCopyButton.jsx';
import PortalMenu from '../../../components/common/PortalMenu.jsx';
import { summarizeIncidentTemplate } from '../../settings/constants/settingsDefaults.js';
import { inquirySystemControls } from '../domain/inquirySystemControls.js';
import { systemCreationIds } from '../layout/inquiryCreationLayout.js';
import './systemFieldsCard.css';

const fieldBase = 'inquiry-input-surface h-[34px] w-full rounded-lg px-3 text-[12px] font-semibold shadow-[0_2px_8px_rgba(37,99,235,0.04)] outline-none transition focus:border-blue-500';
const LABEL_SYSTEM_FIELDS = 'שדות מערכת';
const LABEL_OPENED_BY = 'פותח פנייה:';
const LABEL_HISTORY = 'היסטוריית לקוח';
const LABEL_CUSTOMER_ID = inquirySystemControls.customerId.name;
const LABEL_CUSTOMER_NAME = inquirySystemControls.customerName.name;
const LABEL_PHONE = inquirySystemControls.phone.name;
const LABEL_PRIORITY = inquirySystemControls.priority.name;
const LABEL_TEMPLATE = 'הוספת תבנית';
const LABEL_TEMPLATE_PICKER = 'בחירת תבנית';
const PLACEHOLDER_CUSTOMER_ID = inquirySystemControls.customerId.placeholder;
const PLACEHOLDER_CUSTOMER_NAME = inquirySystemControls.customerName.placeholder;
const PLACEHOLDER_PHONE = inquirySystemControls.phone.placeholder;
const DEFAULT_DESCRIPTION_LABEL = inquirySystemControls.description.name;
const DEFAULT_DESCRIPTION_PLACEHOLDER = inquirySystemControls.description.placeholder;
const [PRIORITY_LOW, PRIORITY_MEDIUM, PRIORITY_HIGH] = inquirySystemControls.priority.options;

const FieldLabel = ({ children, required, action }) => (
    <div className={`system-fields-card__label ${action ? 'system-fields-card__label--action' : ''} mb-2 flex h-5 items-center justify-between gap-2 text-right text-[12px] font-black inquiry-primary-text`}>
        <label>{children} {required && <span className="text-[var(--color-danger-text)]">*</span>}</label>
        {action}
    </div>
);

const TextField = ({ fieldId, label, required, icon, action, inputComponent: Control = 'input', ...props }) => (
    <div className="min-w-0" data-inquiry-system-field={fieldId} data-learning-anchor={'form-'+fieldId}>
        <FieldLabel required={required} action={action}>{label}</FieldLabel>
        <div className="relative">
            <Control aria-label={label} {...props} className={`${fieldBase} pl-9 text-right`} />
            {icon && <Icon name={icon} className="absolute left-3 top-2.5 h-4 w-4 inquiry-muted-text" />}
        </div>
    </div>
);

const SystemFieldsCard = ({
    inquiryId,
    inquiryNumber,
    fields,
    setField,
    templates,
    templatesLoading = false,
    isTemplateOpen,
    setIsTemplateOpen,
    selectTemplate,
    incidentDescriptionSettings,
    onOpenHistory,
    openedBy,
    historyCount = 0,
    preview = false
}) => {
    const templateButtonRef = useRef(null);
    const checkPaste = (event, field) => {
        const input = event.currentTarget;
        const pasted = event.clipboardData.getData('text');
        if (input.value.length - (input.selectionEnd - input.selectionStart) + pasted.length > 10) {
            event.preventDefault();
            setField(field, input.value.slice(0, input.selectionStart) + pasted + input.value.slice(input.selectionEnd));
        }
    };
    const descriptionLabel = incidentDescriptionSettings?.label || DEFAULT_DESCRIPTION_LABEL;
    const descriptionPlaceholder = incidentDescriptionSettings?.placeholder || DEFAULT_DESCRIPTION_PLACEHOLDER;
    const descriptionHelpText = incidentDescriptionSettings?.helpText || '';
    const descriptionRequired = incidentDescriptionSettings?.required !== false;
    const normalizedTemplates = useMemo(() => templates.filter((template) => template?.id && template?.content), [templates]);

    const controls = {
        customerId: (
                <TextField
                    fieldId="customerId"
                    label={LABEL_CUSTOMER_ID}
                    inputComponent={PersonalNumberSearchInput}
                    maxLength={10}
                    onPaste={event => checkPaste(event, 'personalId')}
                    style={{ textAlign: 'right' }}
                    required
                    icon="user"
                    value={fields.personalId}
                    onValueChange={(value) => setField('personalId', value)}
                    placeholder={PLACEHOLDER_CUSTOMER_ID}
                    action={<button type="button" onClick={onOpenHistory} className="inquiry-control text-right inquiry-control--active inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-black"><Icon name="history" className="h-3.5 w-3.5" /> {LABEL_HISTORY}{historyCount ? ` (${historyCount})` : ''}</button>}
                />),
        customerName: <TextField fieldId="customerName" label={LABEL_CUSTOMER_NAME} required icon="user" value={fields.customerName} onChange={(event) => setField('customerName', event.target.value)} placeholder={PLACEHOLDER_CUSTOMER_NAME} />,
        phone: <TextField fieldId="phone" maxLength={10} onPaste={event => checkPaste(event, 'phone')} label={LABEL_PHONE} required icon="phone" value={fields.phone} onChange={(event) => setField('phone', event.target.value)} placeholder={PLACEHOLDER_PHONE} />,
        priority: (
                <div data-inquiry-system-field="priority" data-learning-anchor="form-priority">
                    <FieldLabel required>{LABEL_PRIORITY}</FieldLabel>
                    <select aria-label={LABEL_PRIORITY} value={fields.priority} onChange={(event) => setField('priority', event.target.value)} className={`${fieldBase} text-right`}>
                        <option>{PRIORITY_LOW}</option>
                        <option>{PRIORITY_MEDIUM}</option>
                        <option>{PRIORITY_HIGH}</option>
                    </select>
                </div>),
        description: (
                <div data-inquiry-system-field="description" className="system-fields-card__description relative flex min-h-0 flex-1 flex-col px-[2px] pb-[2px] pt-[3px]">
                    <div className="system-fields-card__description-label mb-1 flex h-6 items-center justify-between gap-2">
                        <label className="text-[12px] font-black inquiry-primary-text">{descriptionLabel} {descriptionRequired && <span className="text-[var(--color-danger-text)]">*</span>}</label>
                        <button
                            ref={templateButtonRef}
                            type="button"
                            disabled={templatesLoading}
                            onClick={() => setIsTemplateOpen((value) => !value)}
                            className="inquiry-control inquiry-control--active inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-black"
                            aria-expanded={isTemplateOpen}
                            aria-haspopup="dialog"
                        >
                            <Icon name="list" className="h-3.5 w-3.5" />
                            {LABEL_TEMPLATE}
                        </button>
                    </div>

                    <PortalMenu anchorRef={templateButtonRef} open={isTemplateOpen} onClose={() => setIsTemplateOpen(false)}>
                        <div className="system-fields-template-menu inquiry-menu-surface max-h-[320px] w-[320px] overflow-y-auto rounded-2xl p-2 text-right" role="dialog" aria-label={LABEL_TEMPLATE_PICKER} dir="rtl">
                            <div data-learning-anchor="form-template-menu" className="mb-2 flex items-center justify-between gap-2 px-1">
                                <button type="button" onClick={() => setIsTemplateOpen(false)} className="inquiry-control flex h-7 w-7 shrink-0 items-center justify-center rounded-md p-0 inquiry-muted-text" aria-label="סגור בחירת תבנית">
                                    <Icon name="close" className="h-3.5 w-3.5" />
                                </button>
                                <span className="text-[11px] font-black inquiry-muted-text">{LABEL_TEMPLATE_PICKER}</span>
                            </div>
                            {normalizedTemplates.map((template) => (
                                <button key={template.id} type="button" onClick={() => selectTemplate(template)} className="inquiry-menu-item block w-full rounded-xl border border-transparent px-3 py-2 text-right text-[12px] font-semibold leading-5 transition hover:border-[var(--color-border-strong)] focus:border-[var(--color-primary)] focus:outline-none">
                                    <span className="block text-[12px] font-black inquiry-primary-text">{summarizeIncidentTemplate(template.content)}</span>
                                    <span className="mt-1 block whitespace-pre-line text-[11px] inquiry-muted-text">{template.content}</span>
                                </button>
                            ))}
                            {!normalizedTemplates.length && <div className="px-3 py-4 text-center text-[12px] font-bold inquiry-muted-text">לא הוגדרו תבניות עדיין.</div>}
                        </div>
                    </PortalMenu>

                    <textarea
                        data-learning-anchor="form-description"
                        aria-label={descriptionLabel}
                        value={fields.description}
                        onChange={(event) => setField('description', event.target.value)}
                        className="inquiry-input-surface min-h-0 flex-1 resize-none overflow-y-auto rounded-xl border-2 border-blue-600 px-4 py-3 text-right text-[13px] font-semibold leading-6 outline-none box-border"
                        placeholder={descriptionPlaceholder}
                    />
                    {descriptionHelpText && <p className="mt-2 text-right text-[11px] font-semibold leading-5 inquiry-muted-text">{descriptionHelpText}</p>}
                </div>)
    };
    return (
        <section className="system-fields-card inquiry-panel flex h-full min-h-0 basis-[36%] flex-col overflow-hidden rounded-2xl p-4" dir="rtl"
            inert={preview ? '' : undefined} data-creation-system-preview={preview || undefined}>
            <div className="system-fields-card__header shrink-0 border-b border-[var(--color-border)] pb-3">
                <div className="flex items-center gap-3">
                    <h2 className={preview ? '' : 'text-lg font-black inquiry-primary-text'}>{preview && <Icon name="database" />}{LABEL_SYSTEM_FIELDS}</h2>
                    {!preview && <TicketNumberCopyButton number={inquiryNumber} displayValue={inquiryId} />}
                </div>
                <div className="system-fields-card__creator mt-3 flex items-center gap-2 text-[12px] font-bold inquiry-secondary-text">
                    {preview ? <Icon name="user" /> : <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-white dark:bg-slate-700">ע</span>}
                    <span>{LABEL_OPENED_BY}</span>
                    <span className="font-black inquiry-primary-text">{openedBy || 'המשתמש המחובר'}</span>
                    {preview && <TicketNumberCopyButton displayValue={inquiryId} />}
                </div>
            </div>

            {!preview && <CustomerContactLookup personalNumber={fields.personalId} name={fields.customerName} phone={fields.phone}
                onName={value => setField('customerName', value)} onPhone={value => setField('phone', value)} />}
            <div className="system-fields-card__body min-h-0 flex-1 pt-3 flex flex-col gap-3">
                {systemCreationIds.map(id => preview ? <div key={id} className="tamar-creation-system-field"><Icon name="lock" />{controls[id]}</div>
                    : <React.Fragment key={id}>{controls[id]}</React.Fragment>)}
            </div>
        </section>
    );
};

export default SystemFieldsCard;
