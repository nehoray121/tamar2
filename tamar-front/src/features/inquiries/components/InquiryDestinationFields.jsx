import React, { useId } from 'react';
import RoomFieldSelect from './RoomFieldSelect.jsx';

function HierarchySelect({ label, selected, options, onChange, disabled }) {
    const id = useId();
    const value = selected?.id || '';
    const display = selected?.name || `בחר ${label}`;
    return (
        <div className="inquiry-room-hierarchy__field">
            <label htmlFor={id}>{label}</label>
            <RoomFieldSelect id={id} value={value} onChange={event => onChange(event.target.value)}
                disabled={disabled || !options.length} displayValue={display} aria-label={label}>
                {!selected && <option value="" disabled>{display}</option>}
                {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
            </RoomFieldSelect>
        </div>
    );
}

export default function InquiryDestinationFields({ selection, disabled = false, className = '' }) {
    const { environments, selectedEnvironment, selectedSubEnvironment, selectedRoom } = selection;
    return (
        <div className={`inquiry-room-hierarchy ${className}`} role="group" aria-label="בחירת סביבה וחדר">
            <HierarchySelect label="סביבה" selected={selectedEnvironment} options={environments} onChange={selection.setEnvironmentId} disabled={disabled} />
            <HierarchySelect label="תת-סביבה" selected={selectedSubEnvironment} options={selectedEnvironment?.subEnvironments ?? []}
                onChange={selection.setSubEnvironmentId} disabled={disabled} />
            <HierarchySelect label="חדר" selected={selectedRoom} options={selectedSubEnvironment?.rooms ?? []}
                onChange={selection.setRoomId} disabled={disabled} />
        </div>
    );
}
