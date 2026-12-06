import { useAppLanguage } from "./AppLanguage.tsx";
import {useEffect,useRef,useState,useSyncExternalStore,useId} from 'react';
import {appUnlock} from './app-unlock.ts';
export function FreshPin({open,busy,error,onConfirm,onCancel}:{open:boolean;busy:boolean;error:string;onConfirm:(pin:string)=>void;onCancel:()=>void}) {
 const { t: appText } = useAppLanguage();
 const dialog=useRef<HTMLDialogElement>(null),[pin,setPin]=useState(''),label=useId();
 const state=useSyncExternalStore(appUnlock.subscribe,appUnlock.snapshot);
 useEffect(()=>{
  if(open&&!state.covered)dialog.current?.showModal();
  else {setPin('');dialog.current?.close();}
 },[open,state.covered]);
 return <dialog className="fresh-pin-dialog" ref={dialog} aria-labelledby={label} onCancel={event=>{event.preventDefault();setPin('');onCancel();}}>
  <form className="app-pin-form" onSubmit={event=>{event.preventDefault();const submitted=pin;setPin('');onConfirm(submitted);}}>
   <h2 id={label}>{appText("confirmWithYourPin")}</h2><p>{appText("enterTheAppPinForThisAction")}</p>
   <label className="field">{appText("appPin")}<input type="password" inputMode="numeric" autoComplete="current-password" pattern="[0-9]{6}" maxLength={6} required autoFocus value={pin} onChange={event=>setPin(event.target.value)} disabled={busy}/></label>
   {error&&<p role="alert" className="error-list">{error}</p>}
   <div className="form-actions"><button className="primary" disabled={busy} type="submit">{appText("confirmAction")}</button><button type="button" disabled={busy} onClick={()=>{setPin('');onCancel();}}>{appText("cancel")}</button></div>
  </form>
 </dialog>;
}
export function useFreshPin() {
 const [open,setOpen]=useState(false);
 const pending=useRef<{resolve:(pin:string)=>void;reject:(error:Error)=>void}|null>(null);
 function cancel(){pending.current?.reject(new Error('Action cancelled.'));pending.current=null;setOpen(false);}
 useEffect(()=>{
  const unsubscribe=appUnlock.subscribe(()=>{if(appUnlock.snapshot().covered)cancel();});
  return()=>{unsubscribe();pending.current?.reject(new Error('Action cancelled.'));pending.current=null;};
 },[]);
 return {confirm:()=>new Promise<string>((resolve,reject)=>{
   if(appUnlock.requestEpoch()===null || pending.current){reject(new Error('Unlock the app before confirming this action.'));return;}
   pending.current={resolve,reject};setOpen(true);
  }),dialog:<FreshPin open={open} busy={false} error="" onConfirm={pin=>{const action=pending.current;pending.current=null;setOpen(false);action?.resolve(pin);}} onCancel={cancel}/>};
}
