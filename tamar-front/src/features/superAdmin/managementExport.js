import ExcelJS from 'exceljs';
import {labels,show} from './management.js';

function download(name,blob){
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function chart(type,d){
    if(type==='none')return null;
    const canvas=document.createElement('canvas');
    canvas.width=1200;canvas.height=290;
    const g=canvas.getContext('2d');
    g.fillStyle='#fff';g.fillRect(0,0,1200,290);
    g.fillStyle='#162344';g.font='22px Arial';g.textAlign='right';
    if(type==='heat'){
        g.fillText('פתיחות לפי יום ושעה',1180,26);
        const max=Math.max(1,...d.heat.flat());
        d.heat.forEach((row,i)=>{
            g.fillStyle='#162344';g.fillText('אבגדהוש'[i],1180,62+30*i);
            row.forEach((v,j)=>{
                g.fillStyle='rgba(52,80,224,'+(.1+.9*v/max)+')';g.fillRect(1092-j*46,40+i*30,44,28);
                g.fillStyle='#162344';if(!i)g.fillText(j,1124-j*46,277);
            });
        });
    }else{
        g.fillText('פתיחות בכתום · סגירות בכחול',1180,26);
        const max=Math.max(1,...d.trend.flatMap(r=>[r.opened,r.closed]));
        d.trend.forEach((r,i)=>{
            const w=1100/d.trend.length,x=50+i*w;
            for(const [j,k] of ['opened','closed'].entries()){
                g.fillStyle=j?'#3557df':'#d88710';
                g.fillRect(x+j*w/2,245,w*.45,-200*r[k]/max);
            }
            if(!(i%Math.ceil(d.trend.length/10)))g.fillText(r.date.slice(5),x+35,273);
        });
    }
    return canvas;
}
// Raster pages retain the browser's Hebrew shaping and installed offline fonts.
function pdf(title,lines,plot){
    const bytes=new TextEncoder(),parts=[],offsets=[0],kids=[];
    let size=0;
    const write=s=>{const chunk=typeof s==='string'?bytes.encode(s):s;parts.push(chunk);size+=chunk.length;};
    const object=(n,s)=>{offsets[n]=size;write(n+' 0 obj\n'+s+'\n');};
    write('%PDF-1.4\n');
    object(1,'<< /Type /Catalog /Pages 2 0 R >>\nendobj');
    const c=document.createElement('canvas');c.width=1240;c.height=1754;
    const g=c.getContext('2d');g.direction='rtl';g.textAlign='right';
    let y;
    function start(){
        g.fillStyle='white';g.fillRect(0,0,c.width,c.height);g.fillStyle='#14234a';g.font='bold 32px Arial';
        g.fillText(title,1180,60,1120);g.font='22px Arial';y=110;
    }
    function finish(){
        const n=3+kids.length*3;
        kids.push(n+' 0 R');
        object(n,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im '+(n+1)+' 0 R >> >> /Contents '+(n+2)+' 0 R >>\nendobj');
        const img=Uint8Array.from(atob(c.toDataURL('image/jpeg',.91).split(',')[1]),v=>v.charCodeAt(0));
        object(n+1,'<< /Type /XObject /Subtype /Image /Width 1240 /Height 1754 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+img.length+' >>\nstream');
        write(img);write('\nendstream\nendobj\n');
        const draw='q 595 0 0 842 0 0 cm /Im Do Q';
        object(n+2,'<< /Length '+draw.length+' >>\nstream\n'+draw+'\nendstream\nendobj');
    }
    start();
    if(plot){g.drawImage(plot,40,y,1160,280);y+=320;}
    for(const line of lines){
        let current='';
        const flush=()=>{if(y>1690){finish();start();}g.fillText(current,1180,y);current='';y+=32;};
        for(const word of line.split(/\s+/u)){
            if(g.measureText(current+' '+word).width>1110)flush();
            if(g.measureText(current+word).width<=1110)current+=word;
            else for(const ch of word){if(g.measureText(current+ch).width>1110)flush();current+=ch;}
            current+=' ';
        }
        flush();y+=10;
    }
    finish();object(2,'<< /Type /Pages /Count '+kids.length+' /Kids ['+kids.join(' ')+'] >>\nendobj');
    const xref=size;
    write('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
    offsets.slice(1).forEach(x=>write(String(x).padStart(10,'0')+' 00000 n \n'));
    write('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF');
    return new Blob(parts,{type:'application/pdf'});
}
export async function output(action,c,d){
    if(action==='print'){
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        window.print();return;
    }
    const title=c.name+' · '+d.period.from+' – '+d.period.to;
    const plot=chart(c.chart,d);
    const summary=c.metrics.map(k=>[labels[k],show(k,d.metrics[k])]);
    const rows=d.rows.items.map(r=>c.columns.map(k=>show(k,r[k],r)));
    if(action==='pdf'){
        download('Tamar.pdf',pdf(title,[...summary.map(r=>r.join(' · ')),...rows.map(r=>r.map((v,i)=>labels[c.columns[i]]+' · '+v).join('    |    '))],plot));return;
    }
    const book=new ExcelJS.Workbook();
    const sheet=book.addWorksheet('נתונים',{views:[{rightToLeft:true,state:'frozen',ySplit:1}]});
    const info=book.addWorksheet('סיכום',{views:[{rightToLeft:true}]});
    // Explicit string cells. No formulas or hyperlinks from user text.
    rows.unshift(c.columns.map(k=>labels[k]));
    for(const [s,list] of [[sheet,rows],[info,[[title],...summary]]]){
        for(const row of list)s.addRow(row.map(v=>String(v??'').replace(/^([\s]*[=+@-])/u,"'$1")));
        s.columns.forEach(col=>{col.width=26;col.alignment={wrapText:true,readingOrder:'rtl'};});
        s.getRow(1).font={bold:true,color:{argb:'FF274ACC'}};
    }
    if(plot)info.addImage(book.addImage({base64:plot.toDataURL(),extension:'png'}),{tl:{col:0,row:summary.length+3},ext:{width:780,height:190}});
    download('Tamar.xlsx',new Blob([await book.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
}
