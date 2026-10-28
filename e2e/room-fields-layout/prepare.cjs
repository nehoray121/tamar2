const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..');
const runId=new Date().toISOString().replace(/[-:.]/g,'');
const output=path.join(root,'artifacts/room-fields-layout',runId);
fs.mkdirSync(path.join(output,'before-source'),{recursive:true});
const files=['tamar-front/src/features/inquiries/components/RoomFieldsCard.jsx','tamar-front/src/features/inquiries/components/roomFieldsCard.css','tamar-front/src/styles.css','tamar-front/src/pages/NewInquiryPage/NewInquiryPage.jsx','tamar-front/src/features/inquiries/__tests__/fakeRoomFields.test.js'];
const sources=files.map(file=>{
  const data=fs.readFileSync(path.join(root,file));
  const dest=path.join(output,'before-source',file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,data,{flag:'wx'});
  return {file,sha256:crypto.createHash('sha256').update(data).digest('hex')};
});
fs.writeFileSync(path.join(output,'before-sources.json'),JSON.stringify(sources,null,2));
for(const [name,args] of [['git-status.txt',['status','--short']],['working-tree.diff',['diff','--',...files]]]) {
  const result=spawnSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true});fs.writeFileSync(path.join(output,name),result.stdout);
}
const pointer=path.join(output,'run.json');fs.writeFileSync(pointer,JSON.stringify({runId,output},null,2));
fs.writeFileSync(path.join(__dirname,'active-run.json'),JSON.stringify({pointer,runId,output},null,2));
console.log(pointer);
