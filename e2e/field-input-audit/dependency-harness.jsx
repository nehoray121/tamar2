import React from 'react';
import { createRoot } from 'react-dom/client';
import { useInquiryForm } from '../../tamar-front/src/features/inquiries/hooks/useInquiryForm.js';
import { useSessionStore } from '../../tamar-front/src/store/session.store.js';
import { DynamicField } from '../../tamar-front/src/features/inquiries/components/RoomFieldsCard.jsx';
import '../../tamar-front/src/features/auth/local/localDevelopmentAuth.js';
import '../../tamar-front/src/styles.css';
// Only used by the completely intercepted browser fixture, never a real API.
const environment = { id: '222222222222222222222222', name: 'בדיקה' };
const room = { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', environmentId: environment.id, subEnvironmentId: '333333333333333333333333' };
useSessionStore.setState({ selectedRoom: room, selectedEnvironment: environment, currentUser: { id: '444444444444444444444444' }, memberships: [], organizationHierarchy: { systems: [], environments: [environment], subEnvironments: [{ id: room.subEnvironmentId, environmentId: environment.id }], rooms: [room] } });
function Harness() {
    const form = useInquiryForm();
    const byId = new Map(form.dynamicFields.map(field => [field.id, field]));
    return <main style={{ maxWidth: 700, margin: 20 }}>
        {form.initialLoading ? 'טוען' : form.dynamicFields.map(field => <DynamicField key={field.id} field={field} value={form.fields[field.id]} values={form.fields} fieldsById={byId} onChange={form.setField} />)}
        <output data-testid="dependency-values">{JSON.stringify(form.fields)}</output>
    </main>;
}
createRoot(document.getElementById('root')).render(<Harness />);
