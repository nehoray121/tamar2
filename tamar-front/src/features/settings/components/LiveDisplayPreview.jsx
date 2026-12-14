import {InquiryDetailHeading, InquiryDetailCard} from '../../../pages/TicketListPage/InquiryDetailReadView.jsx';
import '../../../pages/TicketListPage/ticketView.v1.css';
import React, { useState } from 'react';
import InquiryFormCanvas from '../../inquiries/layout/InquiryFormCanvas.jsx';
import { InquiryListRow } from '../../tickets/components/InquiryListRow.jsx';
import './liveDisplayPreview.css';
import SettingHelp from './SettingHelp.jsx';
import { inquiryDetailLayout } from '../../inquiries/layout/inquiryDetailLayout.js';

export default function LiveDisplayPreview({surface,fields,sections,tableFields,tableColumnSettings,values,general,layout}) {
    const [expanded,setExpanded]=useState(()=>surface==='table'||!window.matchMedia('(max-width: 900px)').matches);
    // Values belong only to this render; no settings setter, repository, or actions are exposed.
    const ticket={ticketId:'preview-only',boardItemId:'preview-only',displayId:'דוגמה בלבד',priority:'נמוכה',phone:'טלפון לדוגמה',customerId:'000000000',date:'16/09/2026',description:'תוכן סינתטי לתצוגה בלבד',room:'חדר לדוגמה',fieldValues:{...values,customerName:'לקוח לדוגמה'},status:'OPEN',createdAt:'2026-09-16T10:00:00Z',ticket:{subject:'נושא לדוגמה',creator:{displayName:'פותח לדוגמה'},closure:null}};
    const detail = layout || inquiryDetailLayout({ fields, sections, general });
    const detailValues = Object.fromEntries(detail.fields.map(field => [field.id, values?.[field.id] ?? 'ערך לדוגמה']));
    return <aside className="tamar-live-preview" data-surface={surface} aria-label="תצוגה מקדימה חיה" data-testid="live-display-preview">
        <header><div className="tamar-setting-heading"><strong>תצוגה מקדימה חיה · {surface==='table'?'שורת פנייה':'פרטי פנייה'}</strong>
            <SettingHelp label="תצוגה מקדימה חיה">ראו איך התצורה תיראה למשתמשים, עם פנייה לדוגמה.</SettingHelp>
        </div><button type="button" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?'צמצום':'פתיחה'}</button></header>
        <p>נתוני דוגמה בלבד · התצורה הנוכחית, כולל שינויים שטרם נשמרו</p>
        {expanded&&<div className="tamar-live-preview-body" tabIndex={0} aria-label="גלילת התצוגה המקדימה">
            {surface==='table'?<div className="tamar-live-table" inert=""><InquiryListRow ticket={ticket} viewType="open" tableFields={tableFields} tableColumnSettings={tableColumnSettings} general={general} fieldDefinitions={fields} preview /></div>:<>
                {!sections.some(section => section.fields.some(field => field.visible !== false)) && <p className="tamar-display-empty">לא נבחרו שדות חדר. מוצגים פרטי המערכת הקבועים.</p>}
                <InquiryFormCanvas fields={detail.fields} sections={detail.sections} values={detailValues} preview className="tamar-ticket-readview" renderSectionHeader={({section,sectionIndex})=><InquiryDetailHeading section={section} sectionIndex={sectionIndex} />} renderField={({field})=><InquiryDetailCard field={field} value={detailValues[field.id]} />} />
            </>}
        </div>}
    </aside>;
}
