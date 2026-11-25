import React from 'react';
import Icon from '../../../components/common/TamarIcon.jsx';
import { SlaFilter } from '../../sla/SlaControls.jsx';
import './dashboardFilterToolbar.css';
import ExcelButton from '../../../components/ui/ExcelButton.jsx';

const DateControl = ({ label, value, onChange }) => (
    <label className="tamar-period-toolbar-v1__control tamar-period-toolbar-v1__date">
        <span>{label}</span>
        <input type="date" aria-label={label} value={value || ''}
            onChange={(event) => onChange(event.target.value)} />
    </label>
);
const SelectControl = ({ label, value, onChange, options }) => (
    <label className="tamar-period-toolbar-v1__control">
        <span>{label}</span>
        <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
            {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
    </label>
);

const DashboardFilterToolbar = ({ isExpanded, filters, setFilters, categoryOptions, sortOptions, onExport, exportDisabled, exportBusy }) => (
    <div className="dashboard-filter-toolbar-v4a tamar-period-toolbar-v1" data-expanded={isExpanded ? 'true' : 'false'} dir="rtl">
        <div className="tamar-period-toolbar-v1__heading"><Icon name="filter" className="h-3.5 w-3.5" /><span data-learning-anchor="dashboard-filters">מסננים</span></div>
        <div className="tamar-period-toolbar-v1__row">
            {filters.category === 'period' ? (
                <div className="tamar-period-toolbar-v1__grouping" role="group" aria-label="קיבוץ לפי תקופה">
                    {[['daily', 'יומי'], ['weekly', 'שבועי'], ['monthly', 'חודשי']].map(([value, label]) => (
                        <button key={value} type="button" aria-pressed={filters.grouping === value}
                            onClick={() => setFilters((current) => ({ ...current, grouping: value }))}>{label}</button>
                    ))}
                </div>
            ) : <div className="tamar-period-toolbar-v1__context"><Icon name="chartBar" className="h-3.5 w-3.5" /><span>מקובץ לפי ערכי השדה</span></div>}
            <DateControl label="מתאריך" value={filters.dateFrom} onChange={(value) => setFilters((current) => ({ ...current, dateFrom: value }))} />
            <DateControl label="עד" value={filters.dateTo} onChange={(value) => setFilters((current) => ({ ...current, dateTo: value }))} />
            <SelectControl label="קטגוריה" value={filters.category} options={categoryOptions} onChange={(value) => setFilters((current) => ({ ...current, category: value }))} />
            <SlaFilter label="SLA" value={filters.slaStatus} onChange={(value) => setFilters((current) => ({ ...current, slaStatus: value }))} />
            <SelectControl label="מיון" value={filters.sortOrder} options={sortOptions} onChange={(value) => setFilters((current) => ({ ...current, sortOrder: value }))} />
            <ExcelButton data-learning-anchor="dashboard-export" onClick={onExport} disabled={exportDisabled} busy={exportBusy} title="ייצוא כל העמודים ל־Excel" />
        </div>
    </div>
);
export default DashboardFilterToolbar;
