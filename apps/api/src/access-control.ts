import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {mkdirSync,chmodSync,writeFileSync,readFileSync,renameSync,unlinkSync,existsSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {accessDirectory,canonicalDatabasePath} from './paths.ts';
import {DomainError} from '@financial-life/domain/contracts';
export type Purpose='setup'|'recover';
type Runtime={origin:string;uiOrigins:string[];instance:string;pid:number};
type Capability={hash:string;purpose:Purpose;instance:string;expiresAt:number};
const forbidden=()=>new DomainError('Use a new local setup or recovery link',403,undefined,'local_capability_required');
const hash=(token:string)=>createHash('sha256').update(token).digest('hex');
export function writePrivateJson(path:string,value:unknown) {
 const temporary=path+'.'+randomBytes(8).toString('hex')+'.tmp';
 try {writeFileSync(temporary,JSON.stringify(value),{mode:0o600,flag:'wx',flush:true});renameSync(temporary,path);}
 finally {try {unlinkSync(temporary);}catch{}}
}
export function createLocalControl(directory:string,origin:string,uiOrigins:string[],now:()=>number) {
 mkdirSync(directory,{recursive:true,mode:0o700});chmodSync(directory,0o700);
 const runtime:Runtime={origin,uiOrigins:[...new Set([origin,...uiOrigins])],instance:randomBytes(32).toString('hex'),pid:process.pid};
 const runtimePath=join(directory,'runtime.json'),mailbox=join(directory,'capability.json');
 writePrivateJson(runtimePath,runtime);
 function read():Capability|undefined {
   try {const c=JSON.parse(readFileSync(mailbox,'utf8')) as Capability;
     if(c.instance===runtime.instance && /^[a-f0-9]{64}$/.test(c.hash) && ['setup','recover'].includes(c.purpose) && Number.isSafeInteger(c.expiresAt) && c.expiresAt>now())return c;
   }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw forbidden();}
 }
 function check(token:string,purpose:Purpose) {
   const c=read();if(!c || c.purpose!==purpose || !/^[a-f0-9]{64}$/.test(token) || !timingSafeEqual(Buffer.from(c.hash,'hex'),Buffer.from(hash(token),'hex')))throw forbidden();return c;
 }
 return {read,check,consume(token:string,purpose:Purpose){check(token,purpose);unlinkSync(mailbox);},
   close(){try{if(JSON.parse(readFileSync(runtimePath,'utf8')).instance===runtime.instance)unlinkSync(runtimePath);}catch{}}};
}
export async function issueLocalAccessCapability({databasePath,purpose,uiOrigin}:{databasePath:string;purpose:Purpose;uiOrigin?:string}):Promise<string> {
 if(!isAbsolute(databasePath) || !['setup','recover'].includes(purpose))throw Error('Use an absolute database path and setup or recover');
 let directory:string,runtime:Runtime;
 try {directory=accessDirectory(canonicalDatabasePath(databasePath));runtime=JSON.parse(readFileSync(join(directory,'runtime.json'),'utf8'));process.kill(runtime.pid,0);
   const origin=new URL(runtime.origin);if(origin.protocol!=='http:' || origin.hostname!=='127.0.0.1' || !/^[a-f0-9]{64}$/.test(runtime.instance))throw Error();
 }catch{throw Error('Start this local installation before PIN setup or recovery');}
 if(purpose==='setup' && existsSync(join(directory,'state.json')))throw Error('This device already has access state. Use explicit PIN recovery.');
 const target=uiOrigin??runtime.origin;if(!runtime.uiOrigins.includes(target))throw Error('The UI origin is not configured for this installation');
 const token=randomBytes(32).toString('hex');
 writePrivateJson(join(directory,'capability.json'),{hash:hash(token),purpose,instance:runtime.instance,expiresAt:Date.now()+300000} satisfies Capability);
 const url=new URL(target);url.hash=new URLSearchParams({capability:token,purpose}).toString();return url.href;
}
