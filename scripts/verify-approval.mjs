#!/usr/bin/env node
import {readFileSync,statSync} from 'node:fs';
import {verifyApproval} from '../shared/approval/verify.mjs';
export {verifyApproval};
if(process.argv[1] && import.meta.url===new URL(`file://${process.argv[1]}`).href) {
  try {
    const path=process.argv[2];if(!path||statSync(path).size>65536)throw new Error();
    const result=verifyApproval(JSON.parse(readFileSync(path,'utf8')),process.argv[3]);
    console.log(JSON.stringify(result,null,2));process.exitCode=result.status==='VALID'?0:1;
  }catch{console.error('Usage: node scripts/verify-approval.mjs envelope.json [trusted-public-key-sha256]');process.exitCode=2;}
}
