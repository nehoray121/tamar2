'use strict';
module.exports=async function* (source){
 for await(const event of source){
  if(!['test:pass','test:fail','test:summary'].includes(event.type))continue;
  const d=event.data;
  yield JSON.stringify({event:event.type,at:new Date().toISOString(),name:d.name,file:d.file,line:d.line,column:d.column,nesting:d.nesting,type:d.details?.type,testNumber:d.testNumber,durationMs:d.details?.duration_ms,skip:d.skip,todo:d.todo,error:d.details?.error?{message:d.details.error.message,code:d.details.error.code,failureType:d.details.error.failureType}:undefined,counts:d.counts})+'\n';
 }
};
