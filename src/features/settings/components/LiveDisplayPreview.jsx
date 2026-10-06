import {InquiryDetailHeading, InquiryDetailCard} from '../../../pages/TicketListPage/InquiryDetailReadView.jsx';
import '../../../pages/TicketListPage/ticketView.v1.css';
import React, { useState } from 'react';
import InquiryFormCanvas from '../../inquiries/layout/InquiryFormCanvas.jsx';
import { InquiryListRow } from '../../tickets/components/InquiryListRow.jsx';
import './liveDisplayPreview.css';

export default function LiveDisplayPreview({surface,fields,sections,tableFields,values}) {
    const [expanded,setExpanded]=useState(()=>!window.matchMedia('(max-width: 900px)').matches);
    // Values belong only to this render; no settings setter, repository, or actions are exposed.
    const ticket={ticketId:'preview-only',boardItemId:'preview-only',displayId:'דוגמה בלבד',priority:'נמוכה',phone:'טלפון לדוגמה',customerId:'000000000',date:'16/09/2026',description:'תוכן סינתטי לתצוגה בלבד',room:'חדר לדוגמה',fieldValues:values,status:'OPEN'};
    return <aside className="tamar-live-preview" aria-label="תצוגה מקדימה חיה" data-testid="live-display-preview">
        <header><strong>תצוגה מקדימה חיה · {surface==='table'?'שורת פנייה':'פרטי פנייה'}</strong><button type="button" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?'צמצום':'פתיחה'}</button></header>
        <p>נתוני דוגמה בלבד · התצורה הנוכחית, כולל שינויים שטרם נשמרו</p>
        {expanded&&<div className="tamar-live-preview-body" tabIndex={0} aria-label="גלילת התצוגה המקדימה">
            {surface==='table'?<div className="tamar-live-table" inert=""><InquiryListRow ticket={ticket} viewType="open" tableFields={tableFields} fieldDefinitions={fields} preview /></div>:<InquiryFormCanvas fields={fields} sections={sections} values={values} preview className="tamar-ticket-readview" renderSectionHeader={({section,sectionIndex})=><InquiryDetailHeading section={section} sectionIndex={sectionIndex} />} renderField={({field})=><InquiryDetailCard field={field} value={values[field.id]} />} />}
        </div>}
    </aside>;
}
