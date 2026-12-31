import {createHash,createPublicKey,verify} from 'node:crypto';
import {canonicalDecision,readStatement} from './canonical.mjs';

export function verifyApproval(envelope, trustedKeyId) {
  try {
    if(envelope.signatureState==='UNSIGNED')return {status:'UNVERIFIABLE',reason:'Unsigned decision'};
    if(envelope.formatVersion!==1 || envelope.algorithm!=='Ed25519')return {status:'UNSUPPORTED'};
    const fields=readStatement(envelope.statement);
    if(!fields)return {status:'TAMPERED'};
    const signoff=fields.format==='modulo.signoff-v1';
    if(canonicalDecision(fields)!==envelope.statement)return {status:'TAMPERED'};
    const publicBytes=Buffer.from(envelope.publicKey,'base64');
    const keyId=createHash('sha256').update(publicBytes).digest('hex');
    const digest=createHash('sha256').update(envelope.statement,'utf8').digest('hex');
    if(keyId!==envelope.keyId || keyId!==(signoff?fields.key_id:fields.keyId) || digest!==envelope.digest || (signoff?fields.receipt_id:fields.decisionId)!==envelope.decisionId || !signoff&&createHash('sha256').update(fields.comment,'utf8').digest('hex')!==fields.commentDigest)return {status:'TAMPERED'};
    const key=createPublicKey({key:publicBytes,format:'der',type:'spki'});
    if(key.asymmetricKeyType!=='ed25519'||!verify(null,Buffer.from(envelope.statement,'utf8'),key,Buffer.from(envelope.signature,'base64')))return {status:'TAMPERED'};
    return {status:'VALID',identity:trustedKeyId===keyId?'TRUSTED_KEY':'UNTRUSTED_KEY',keyId,anchoring:'NOT_VERIFIED',wallet:'NOT_PROVIDED',...(signoff&&{signoff:fields})};
  } catch {return {status:'UNVERIFIABLE',reason:'Malformed or unsupported signature envelope'};}
}
