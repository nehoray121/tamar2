import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import SystemFieldsCard from '../../tamar-front/src/features/inquiries/components/SystemFieldsCard.jsx';
import { DynamicField } from '../../tamar-front/src/features/inquiries/components/RoomFieldsCard.jsx';
import InquiryFormField from '../../tamar-front/src/features/inquiries/layout/InquiryFormField.jsx';
import { LocalDevelopmentLogin } from '../../tamar-front/src/features/auth/local/LocalDevelopmentAuthUi.jsx';
import '../../tamar-front/src/features/auth/local/localDevelopmentAuth.js';
import { CreateItemFormPanel } from '../../tamar-front/src/pages/HierarchyPage/CreateItemModal.jsx';
import InquiryCategoryDialog from '../../tamar-front/src/features/tickets/components/InquiryCategoryDialog.jsx';
import CloseInquiryDialog from '../../tamar-front/src/features/tickets/components/CloseInquiryDialog.jsx';
import DashboardFilterToolbar from '../../tamar-front/src/features/dashboard/components/DashboardFilterToolbar.jsx';
import { CreateUserPanel } from '../../tamar-front/src/pages/UserManagementPage/UserManagementPage.jsx';
import '../../tamar-front/src/styles.css';

function Harness() {
    const [fields, setFields] = useState({ personalId: '', customerName: '', phone: '', priority: 'נמוכה-3', description: '', customerId: '' });
    const [tick, setTick] = useState(0);
    const [edited, setEdited] = useState('initial');
    const [login, setLogin] = useState('');
    const [panel, setPanel] = useState('');
    const [attempts, setAttempts] = useState(0);
    const [submitted, setSubmitted] = useState(null);
    const [typed, setTyped] = useState({ checkboxes: ['historical'], time: '', date: '', multiselect: [], select: '', longtext: '' });
    const [filters, setFilters] = useState({ category: 'period', grouping: 'daily', dateFrom: '', dateTo: '', sortOrder: 'asc', slaStatus: 'all' });
    const submit = async value => { setAttempts(attempts + 1); if (!attempts) throw Error('כשל בדיקה זמני'); setSubmitted(value); setPanel(''); return value; };
    const setField = (id, value) => setFields(current => ({ ...current, [id]: value }));
    return <main dir="rtl" style={{ maxWidth: 900, margin: '20px auto', padding: 12 }}>
        <button onClick={() => setTick(tick + 1)}>רינדור נוסף {tick}</button>
        <button onClick={() => { document.documentElement.classList.toggle('dark'); document.documentElement.dataset.theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light'; }}>החלפת ערכת צבע</button>
        <SystemFieldsCard fields={fields} setField={setField} templates={[]} incidentDescriptionSettings={{}} />
        <section aria-label="dynamic-customer"><DynamicField field={{ id: 'customerId', type: 'text', name: 'מזהה דינמי' }} value={fields.customerId} values={fields} fieldsById={new Map()} onChange={setField} /></section>
        <section aria-label="edit-customer"><InquiryFormField field={{ id: 'customerId', type: 'text', name: 'מזהה בעריכה' }} value={fields.customerId} editable onChange={setField} /></section>
        <section aria-label="controlled-reset"><InquiryFormField field={{ id: 'ordinary', type: 'text', name: 'טקסט רגיל' }} value={edited} editable onChange={(_, value) => setEdited(value)} />
            <button onClick={() => setEdited('')}>איפוס ערך מבוקר</button><output data-testid="edited-value">{edited}</output></section>
        <output data-testid="fields-value" style={{ overflowWrap: 'anywhere' }}>{JSON.stringify(fields)}</output>
        <LocalDevelopmentLogin onLogin={async value => { setLogin(value); return false; }} /><output data-testid="login-value">{login}</output>
        <section aria-label="field-types">
            {Object.keys(typed).map(type => <DynamicField key={type} field={{ id: type, type, name: `סוג ${type}`, required: type === 'checkboxes', options: ['A', 'B'] }} value={typed[type]} values={typed} fieldsById={new Map()} onChange={(key, value) => setTyped(current => ({ ...current, [key]: value }))} />)}
            <InquiryFormField field={{ id: 'readonly', type: 'text', name: 'תצוגה בלבד' }} value="S001234" />
            <output data-testid="typed-values" style={{ overflowWrap: 'anywhere' }}>{JSON.stringify(typed)}</output>
        </section>
        <DashboardFilterToolbar isExpanded filters={filters} setFilters={setFilters} categoryOptions={[{ value: 'period', label: 'תקופה' }]} sortOptions={[{ value: 'asc', label: 'עולה' }, { value: 'desc', label: 'יורד' }]} onExport={() => {}} />
        <output data-testid="filters-value" style={{ overflowWrap: 'anywhere' }}>{JSON.stringify(filters)}</output>
        {['hierarchy', 'category', 'closure', 'identity'].map(value => <button key={value} onClick={() => { setAttempts(0); setPanel(value); }}>פתח {value}</button>)}
        {panel === 'identity' && <CreateUserPanel managementApi={{ options: { roles: [], systems: [], environments: [], subEnvironments: [], rooms: [] }, createUser: submit }} onCancel={() => setPanel('')} />}
        {panel === 'hierarchy' && <CreateItemFormPanel type="environment" onCancel={() => setPanel('')} onCreateEnvironment={submit} />}
        <InquiryCategoryDialog open={panel === 'category'} mode="create" onClose={() => setPanel('')} onSubmit={submit} />
        {panel === 'closure' && <CloseInquiryDialog ticket={{ id: 'bbbbbbbbbbbbbbbbbbbbbbbb', ticketVersion: 1 }} open onClose={() => setPanel('')} onClosed={setSubmitted} />}
        <output data-testid="submitted-value">{JSON.stringify(submitted)}</output>
    </main>;
}
createRoot(document.getElementById('root')).render(<Harness />);
