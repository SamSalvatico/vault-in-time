import type { ApiFailure, RowError } from "@financial-life/domain/contracts";
import { Decimal } from "decimal.js";
import { formatDecimal, type AppLanguage } from "@financial-life/i18n";
import { appUnlock } from './app-unlock.ts';
export class RequestError extends Error {
  errors: RowError[];
  code: string;
  constructor(failure: ApiFailure) {
    super(failure.errors.map((e) => e.message).join("; "));
    this.errors = failure.errors;
    this.code = failure.code;
  }
}
let generation:string|null=null;
let writesPaused = false;
export const setDatasetGeneration=(value:string)=>{generation=value;};
export const pauseDatasetWrites = (paused: boolean) => { writesPaused = paused; };
export function announceDatasetReplacement(value:string, automatic = false){
  if(typeof window==='undefined')return;
  const event = automatic ? 'dataset-auto-synced' : 'dataset-replaced';
  const key = automatic ? 'financial-life-automatic-sync-generation' : 'financial-life-dataset-generation';
  try{localStorage.setItem(key,value);}catch{/* Storage can be unavailable; response and focus checks still protect writes. */}
  window.dispatchEvent(new CustomEvent(event,{detail:value}));
}
function replaced(){return new RequestError({code:'dataset_replaced',errors:[{message:'The dataset was replaced. Start a new form or preview using the restored data.'}]});}
export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  if (!path.startsWith('/api/') || !new URL(path, 'http://localhost').pathname.startsWith('/api/'))
    throw new Error('Use a local API path');
  const read = ['GET', 'HEAD'].includes((init?.method ?? 'GET').toUpperCase());
  if (!read && writesPaused && path !== '/api/sync/automatic-setting' && path !== '/api/sync/sign-out')
    throw new RequestError({code:'dataset_replaced',errors:[{message:'Reload the synced data before saving. Your draft is still open.'}]});
  const paused = () => new RequestError({code:'app_locked',errors:[{message:'App access paused. Your draft is intact. Check the result before retrying a save.'}]});
  if (read) await appUnlock.waitForAccess(init?.signal ?? undefined);
  const access = appUnlock.requestEpoch();
  if (access === null) throw paused();
  const expectedGeneration=generation;
  let response: Response;
  try {
    const headers=new Headers(init?.headers);
    if(init?.body)headers.set('Content-Type','application/json');
    if(expectedGeneration)headers.set('x-dataset-generation',expectedGeneration);
    headers.set('x-app-proof',appUnlock.proof()!);
    if(!read && appUnlock.csrf())headers.set('x-app-csrf',appUnlock.csrf()!);
    response = await fetch(path, {...init,credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store',headers});
  } catch {
    if (appUnlock.requestEpoch() !== access) throw paused();
    throw new RequestError({
      code: "network",
      errors: [
        {
          message:
            "Could not reach the local server. Your draft is intact; try again.",
        },
      ],
    });
  }
  if(response.status===401){
    const failure=await response.clone().json().catch(()=>null);
    if(failure?.code==='app_locked'&&appUnlock.requestEpoch()===access){appUnlock.invalidate();throw new RequestError(failure);}
  }
  if (appUnlock.requestEpoch() !== access) throw paused();
  const observed=response.headers.get('x-dataset-generation');
  if(expectedGeneration!==generation)throw replaced();
  if(observed&&generation&&observed!==generation){
    announceDatasetReplacement(observed, response.headers.get('x-dataset-change') === 'automatic-sync');
    if(!path.startsWith('/api/backups/restore')&&!path.startsWith('/api/sync/'))throw replaced();
  }else if(observed&&!generation)generation=observed;
  if (!response.ok) {
    let failure: ApiFailure;
    try {
      failure = await response.json();
    } catch {
      failure = {
        code: "server",
        errors: [
          { message: "The request failed. Your draft is intact; try again." },
        ],
      };
    }
    throw new RequestError(failure);
  }
  const acceptedGeneration = generation;
  const result = response.status === 204 ? (undefined as T) : await response.json() as T;
  if (appUnlock.requestEpoch() !== access) throw paused();
  if (generation !== acceptedGeneration) throw replaced();
  return result;
}
export const write = <T>(path: string, body: unknown, method = "POST", pin?:string) =>
  request<T>(path, { method, body: JSON.stringify(body), ...(pin?{headers:{"x-app-pin":pin}}:{}) });
export function formatNumber(value: string | number | null | undefined) {
  return value == null ? "Unavailable" : new Decimal(value).toFixed(2, Decimal.ROUND_HALF_UP);
}
export function formatExactNumber(value: string) {
  const number = new Decimal(value);
  return number.toFixed(Math.max(2, number.decimalPlaces()));
}
export function displayField(field: string, value: string | boolean | null | undefined, language?: AppLanguage) {
  if (typeof value === "boolean") return String(value);
  return value && ["quantity", "quote", "fee", "actualTotal", "actual_total", "balance", "amount"].includes(field) && /^-?\d+(?:\.\d+)?$/.test(value)
    ? language ? formatDecimal(language, value) : formatNumber(value)
    : value;
}
export function money(value: string | null | undefined) {
  return value == null
    ? "Unavailable"
    : formatNumber(value) + " EUR";
}
