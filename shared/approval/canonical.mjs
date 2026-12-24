export const decisionFields = ['format','keyId','decisionId','requestId','requestRevision','runId','runAttempt','nodeId','blueprintDigest','evidenceDigest','policyDigest','nonceDigest','checkpoint','actor','outcome','comment','commentDigest','decidedAt','idempotencyKey'];
/** A decision in the inbox. The first value of a statement names its format, and with it the others. */
export const signoffFields = ['format','key_id','receipt_id','card_id','card_revision','source','kind','external_id','artifact_sha256','artifact_checked','outcome','principal','rationale','decided_at'];
const FORMATS = {'modulo.approval.decision.v1':decisionFields,'modulo.signoff-v1':signoffFields};
/** The fields of a statement, or undefined if its format is unknown. */
export function readStatement(statement) {
  const values=JSON.parse(statement);
  const names=Array.isArray(values)&&Object.hasOwn(FORMATS,values[0])?FORMATS[values[0]]:undefined;
  return names&&values.length===names.length?Object.fromEntries(names.map((name,index)=>[name,values[index]])):undefined;
}
export function canonicalDecision(fields) {
  if(!Object.hasOwn(FORMATS,fields.format))throw new Error('Unsupported decision format');
  const names=FORMATS[fields.format];
  if(Object.keys(fields).length!==names.length || names.some(key=>!Object.hasOwn(fields,key)))throw new Error('Invalid statement fields');
  const values=names.map(key=>{
    const value=fields[key];if(typeof value!=='string'||value.normalize('NFC')!==value)throw new Error('Invalid statement string');
    for(let i=0;i<value.length;i++){const c=value.charCodeAt(i);if(c>=0xd800&&c<=0xdbff){const next=value.charCodeAt(++i);if(!(next>=0xdc00&&next<=0xdfff))throw new Error('Invalid Unicode');}else if(c>=0xdc00&&c<=0xdfff)throw new Error('Invalid Unicode');}
    return value;
  });
  const canonical=JSON.stringify(values);if(new TextEncoder().encode(canonical).length>32768)throw new Error('Statement too large');return canonical;
}
