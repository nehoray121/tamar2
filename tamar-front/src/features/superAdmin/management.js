import { authenticatedHttpClient } from '../tickets/boards/api/authenticatedHttpClient.js';
export const call=(name,body,signal)=>authenticatedHttpClient('/api/control-center/'+name,
    {method:'POST',body,signal,notifyOnError:false}).then(r=>r.data);
export const labels={
    open:'פניות פתוחות כעת',openedToday:'נפתחו היום',closedToday:'נסגרו היום',unassigned:'ללא מטפל',overdue:'באיחור מעל 48 שעות',
    slaRate:'עמידה ב־SLA בתקופה',average:'זמן טיפול ממוצע',pending:'ממתינות לקבלה',near:'לקראת חריגת SLA',
    received:'התקבלו בהעברה',itzi:'נפתחו מ־IT-Zi',median:'חציון זמן טיפול',
    customers:'לקוחות ייחודיים בתקופה',served:'קיבלו שירות היום',withOpen:'עם פניות פתוחות',returning:'לקוחות חוזרים',
    repeat:'עם תקלות חוזרות',multiple:'עם כמה פתוחות',openersToday:'פתחו פניות היום',assigned:'משתמשים משויכים',
    loginToday:'התחברו היום',online:'מחוברים כעת',active:'פעילים כעת',closersToday:'סגרו פניות היום',
    treatedToday:'טיפלו היום',inactive:'ללא פעילות עסקית היום',visited:'התחברו בתקופה',noActions:'ללא פעולות בתקופה',
    openers:'פתחו בתקופה',opened:'נפתחו',closed:'נסגרו',inProgress:'בטיפול',breached:'חריגות SLA',reopened:'נפתחו מחדש',
    activity:'פניות בתקופה',number:'מספר פנייה',subject:'נושא',room:'חדר',rooms:'חדרים',customer:'מספר אישי',name:'שם',
    priority:'דחיפות',source:'מקור',issue:'סוג תקלה',created:'פתיחה',due:'יעד',handler:'מטפלים',duration:'משך טיפול',
    sla:'SLA',wait:'המתנה לפעולה',latest:'פנייה אחרונה',count:'כמות',last:'פעולה אחרונה',lastSeen:'חיבור אחרון',
    edited:'נערכו',treated:'טופלו',transferred:'הועברו',actions:'פעולות',action:'פעולה',at:'מועד',metric:'מדד',
    value:'ערך',affected:'לקוחות שהושפעו',before:'בתקופה הקודמת',reason:'סיבה לזיהוי',possible:'חשד לתקלה רוחבית',
    todayCount:'פניות שנפתחו היום',todayRooms:'חדרי פתיחה היום',openingRooms:'חדרי פתיחה בתקופה',
    phone:'טלפון',description:'תיאור',treatment:'אופן טיפול',status:'מצב',summary:'סיכום',issues:'תקלות',loads:'עומסים'
};
export const ticketKeys=Object.keys(labels).slice(0,12);
export const customerKeys=Object.keys(labels).slice(12,18);
export const userKeys=Object.keys(labels).slice(18,26);
const codes={OPEN:'פתוחה',CLOSED:'סגורה',ITZI:'IT-Zi',TAMAR:'תמר',LOW:'נמוכה',HIGH:'גבוהה',CRITICAL:'קריטית',MEDIUM:'בינונית',
    near:'מתקרבת ליעד',met:'בזמן',breached:'חריגה',within:'בזמן',closed_met:'נסגרה בזמן',closed_breached:'נסגרה באיחור',
    missing:'חסר יעד',none:'ללא SLA',opened:'פתיחה',closed:'סגירה',reopened:'פתיחה מחדש',edited:'עריכה',
    transferred:'העברה',received:'קבלה',assigned:'שיוך מטפל',cancelled:'ביטול העברה'};
export function show(key,v,row={}){
    if(v==null||v==='')return '—';
    if(typeof v==='boolean')return v?'כן':'לא';
    if(key==='metric')return labels[v]||v;
    if(key==='value')return show(row.metric,v);
    if(['duration','wait','average','median'].includes(key)){
        const m=Math.round(v/60000);
        return m>=60?Math.floor(m/60)+' ש׳ '+m%60+' דק׳':m+' דק׳';
    }
    if(key==='slaRate')return v+'%';
    if(typeof v==='string'&&/^\d{4}-\d\d-\d\dT/.test(v)&&Number.isFinite(Date.parse(v)))return new Date(v).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem',dateStyle:'short',timeStyle:'short'});
    return ['priority','source','status','sla','action'].includes(key)&&Object.hasOwn(codes,v)?codes[v]:String(v);
}
export function columns(list){
    if(customerKeys.includes(list))return ['name','customer','count','open','closed','rooms','repeat','latest'];
    if(list==='openersToday')return ['name','todayCount','todayRooms'];
    if(list==='openers')return ['name','opened','openingRooms','todayCount','todayRooms','last'];
    if([...userKeys,'openers','visited','noActions'].includes(list))return ['name','visited','online','active','opened','closed','edited','treated','received','transferred','open','slaRate','last','lastSeen'];
    if(list==='issues')return ['issue','count','affected','repeat','before','possible','reason'];
    if(list==='loads')return ['name','opened','closed','open','received','reopened','breached','average','wait','slaRate','before'];
    if(list==='events')return ['at','number','room','name','action'];
    if(list==='summary')return ['metric','value'];
    return ['number','subject','room','name','customer','priority','source','created','closed','handler','sla','due','duration','wait'];
}
