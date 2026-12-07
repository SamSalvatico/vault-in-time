import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, chmodSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {createLocalControl,writePrivateJson} from './access-control.ts';
import type {Purpose} from './access-control.ts';
import { createSessions } from './access-sessions.ts';
import { DomainError } from '@financial-life/domain/contracts';

const N = 131072, r = 8, p = 1;
type Credential = {version:1; salt:string; key:string; N:number; r:number; p:number; failures:number; retryAt:number};
const eventTypes=['pin_cooldown','pin_recovered','pin_changed','sync_setup_completed','sync_code_revealed','sync_device_approved','sync_dataset_replaced','sync_code_rotated','sync_history_trashed'] as const;
type SecurityEvent={type:typeof eventTypes[number];at:string};
export const accessError = (message:string, status=401, code='app_locked') => new DomainError(message,status,undefined,code);
function derive(pin:string,salt:string):Promise<Buffer> {
  return new Promise((resolve,reject) => scrypt(pin,Buffer.from(salt,'hex'),32,{N,r,p,maxmem:256*1024*1024},(error,key)=>error?reject(error):resolve(key)));
}
function validState(s:Credential) {
  return s?.version===1 && typeof s.salt==='string' && typeof s.key==='string' && /^[a-f0-9]{32}$/.test(s.salt) && /^[a-f0-9]{64}$/.test(s.key) &&
    s.N===N && s.r===r && s.p===p && Number.isInteger(s.failures) && s.failures>=0 && s.failures<=5 &&
    Number.isSafeInteger(s.retryAt) && s.retryAt>=0;
}
export function createAppAccess({statePath, now=Date.now}:{statePath:string;now?:()=>number}) {
  const sessions=createSessions({now});
  const eventPath=join(dirname(statePath),'events.json');
  let control:ReturnType<typeof createLocalControl>|undefined,observedRecovery:string|undefined,recoveryPending=false;
  let state:Credential|undefined, corrupt=false, revision=0;
  try { state=JSON.parse(readFileSync(statePath,'utf8')); if(!validState(state!)) throw Error(); }
  catch(error) { if((error as NodeJS.ErrnoException).code!=='ENOENT') corrupt=true; state=undefined; }
  let queue:Promise<unknown>=Promise.resolve();
  function serialized<T>(work:()=>Promise<T>):Promise<T> {
    const result=queue.then(work); queue=result.catch(()=>{}); return result;
  }
  function persist(next:Credential) {
    const temporary=`${statePath}.${randomBytes(8).toString('hex')}.tmp`;
    try {
      mkdirSync(dirname(statePath),{recursive:true,mode:0o700});
      chmodSync(dirname(statePath),0o700);
      writeFileSync(temporary,JSON.stringify(next),{mode:0o600,flag:'wx'});
      renameSync(temporary,statePath);
      state=next; corrupt=false;
    } catch { corrupt=true; try {unlinkSync(temporary);} catch {} throw accessError('Local access state is unavailable',503,'access_unavailable'); }
  }
  function recordEvent(type:SecurityEvent['type']) {
    try {
      let history:SecurityEvent[]=[];
      try {history=JSON.parse(readFileSync(eventPath,'utf8'));}
      catch(error) {if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
      if(!Array.isArray(history)||history.some(event=>!event||!eventTypes.includes(event.type)||
        typeof event.at!=='string'||new Date(event.at).toISOString()!==event.at))throw Error('Invalid security history');
      const events=history.slice(-99).map(event=>({type:event.type,at:event.at}));
      events.push({type,at:new Date(now()).toISOString()});
      writePrivateJson(eventPath,events);
    } catch {console.warn('Could not record local security history. Check access directory permissions.');}
  }
  function observeRecovery() {
    const c=control?.read();
    if(c?.purpose==='recover' && c.hash!==observedRecovery) {observedRecovery=c.hash;recoveryPending=true;revision++;sessions.revokeAll();}
  }
  function requireSession(token:string|undefined) {
    observeRecovery();
    if(corrupt || recoveryPending)throw accessError('Use local PIN recovery');
    return sessions.require(token);
  }
  function current(stamp:number) {
    observeRecovery();
    if(stamp!==revision) throw accessError('App access changed. Unlock again.');
  }
  async function verify(pin:string,stamp:number) {
    current(stamp);
    if(!state || corrupt) throw accessError('Use local PIN setup or recovery');
    if(state.retryAt>now()) throw accessError('Wait before trying the PIN again',429,'pin_cooldown');
    const saved=state;
    const key=/^\d{6}$/.test(pin)?await derive(pin,saved.salt):undefined;
    current(stamp);
    const ok=key && timingSafeEqual(key,Buffer.from(saved.key,'hex'));
    const failures=ok?0:(saved.retryAt && saved.retryAt<=now()?0:saved.failures)+1;
    const retryAt=failures>=5?now()+30000:0;
    persist({...saved,failures,retryAt});
    if(retryAt)recordEvent('pin_cooldown');
    if(!ok) throw accessError('PIN is incorrect',401,'invalid_pin');
  }
  async function replace(pin:string,confirmation:string,stamp:number,beforeCommit?:()=>void) {
    if(!/^\d{6}$/.test(pin) || pin!==confirmation) throw accessError('Enter and confirm a six-digit PIN',422,'invalid_pin');
    const salt=randomBytes(16).toString('hex');
    const key=await derive(pin,salt);
    current(stamp);
    beforeCommit?.();
    persist({version:1,salt,key:key.toString('hex'),N,r,p,failures:0,retryAt:0});
  }
  return {
    ...sessions,
    recordEvent,
    require:requireSession,
    status(token:string|undefined) {observeRecovery();return corrupt || recoveryPending?{unlocked:false}:sessions.status(token);},
    presence(token:string,input:import('./access-sessions.ts').Presence) {requireSession(token);return sessions.presence(token,input);},
    startLocalControl(origin:string,allowedUiOrigins:string[]) {control?.close();control=createLocalControl(dirname(statePath),origin,allowedUiOrigins,now);},
    close() {sessions.revokeAll();control?.close();control=undefined;},
    completeSetup(capability:string,purpose:Purpose,pin:string,confirmation:string,origin?:string) {
      observeRecovery();
      return serialized(async()=>{
        if(!control)throw accessError('Use local setup or recovery',403,'local_capability_required');
        control.check(capability,purpose);
        if(purpose==='setup' && (state || corrupt))throw accessError('Use explicit local recovery',403,'local_capability_required');
        const stamp=++revision;
        await replace(pin,confirmation,stamp,()=>control!.consume(capability,purpose));
        recoveryPending=false;sessions.revokeAll();
        if(purpose==='recover')recordEvent('pin_recovered');
        return sessions.issue(origin);
      });
    },
    async unlock(pin:string,origin?:string) { observeRecovery();if(recoveryPending)throw accessError('Complete local PIN recovery');const stamp=revision; return serialized(async()=>{await verify(pin,stamp);current(stamp);return sessions.issue(origin);}); },
    async verifySensitive(token:string,pin:string|undefined) {
      requireSession(token);
      if(pin===undefined)throw accessError('Confirm this action with your PIN',409,'pin_required');
      const stamp=revision;
      return serialized(async()=>{requireSession(token);await verify(pin,stamp);current(stamp);requireSession(token);});
    },
    async changePin(token:string,currentPin:string,next:string,confirmation:string) {
      requireSession(token); const stamp=++revision;
      return serialized(async()=>{
        requireSession(token);await verify(currentPin,stamp);requireSession(token);
        await replace(next,confirmation,stamp,()=>requireSession(token));
        sessions.revokeAll();recordEvent('pin_changed');
      });
    },
    configured:()=>!!state && !corrupt,
    recoveryRequired:()=>corrupt || recoveryPending,
    retryAt:()=>state?.retryAt||0,
    verifyPin(pin:string) { const stamp=revision; return serialized(()=>verify(pin,stamp)); },
    replaceCredential(pin:string,confirmation:string) { const stamp=++revision; return serialized(async()=>{await replace(pin,confirmation,stamp);sessions.revokeAll();}); },
  };
}
export type AppAccess = ReturnType<typeof createAppAccess>;
