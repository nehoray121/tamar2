import React, { useId } from 'react';
import './dashboardSource.css';

export const dashboardSourceLabel = value => value === 'ITZI' ? 'אפליקציות' : value === 'TAMAR' ? 'תמר' : 'הכול';

export default function DashboardSourceSelect({ value = 'all', onChange }) {
    const name = useId();
    return <div className="dashboard-source" role="radiogroup" aria-label="מקור הפנייה" dir="rtl">
        {['all', 'TAMAR', 'ITZI'].map(source => <label key={source} className="dashboard-source__option"
            title={source === 'ITZI' ? 'אפליקציות — IT-Zi / Operations' : undefined}>
            <input type="radio" name={name} value={source} checked={value === source}
                aria-label={dashboardSourceLabel(source)} onChange={() => onChange?.(source)} />
            <span>{dashboardSourceLabel(source)}</span>
        </label>)}
    </div>;
}
