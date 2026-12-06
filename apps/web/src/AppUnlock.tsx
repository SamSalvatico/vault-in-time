import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { appUnlock } from './app-unlock.ts';
import './styles.css';
import { AppLanguageControl, useAppLanguage } from './AppLanguage.tsx';

const useUnlock = () => useSyncExternalStore(appUnlock.subscribe, appUnlock.snapshot);

function PinForm({ kind, onCancel }: { kind: 'setup' | 'unlock' | 'change'; onCancel?: () => void }) {
  const { t, language } = useAppLanguage();
  const state = useUnlock();
  const [pin, setPin] = useState(''), [next, setNext] = useState(''), [confirmation, setConfirmation] = useState('');
  const [now, setNow] = useState(Date.now);
  const remaining = Math.max(0, Math.ceil((state.retryAt - now) / 1000));
  useEffect(() => {
    setNow(Date.now());
    if (state.retryAt <= Date.now()) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [state.retryAt]);
  useEffect(() => {
    if (!state.visible) { setPin(''); setNext(''); setConfirmation(''); }
  }, [state.visible]);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const values={pin,next,confirmation};
    setPin(''); setNext(''); setConfirmation('');
    if (kind === 'setup') await appUnlock.setup(values.pin, values.confirmation);
    else if (kind === 'unlock') await appUnlock.unlock(values.pin);
    else await appUnlock.changePin(values.pin, values.next, values.confirmation);
  }
  const field = (label: string, value: string, set: (value: string) => void, current: boolean, focus = false) =>
    <label className="field">{label}<input type="password" inputMode="numeric" pattern="[0-9]{6}" maxLength={6}
      autoComplete={current ? 'current-password' : 'new-password'} value={value} required autoFocus={focus}
      aria-describedby={`${kind}-pin-help`} onChange={event => set(event.target.value)} /></label>;
  return <form className="app-pin-form" aria-label={t("appPin")} onSubmit={event => void submit(event)}>
    <fieldset disabled={state.busy}>
      {field(kind === 'setup' ? t("newPin") : kind === 'change' ? t("currentPin") : t("pin"), pin, setPin, kind !== 'setup', true)}
      {kind === 'change' && field(t("newPin"), next, setNext, false)}
      {kind !== 'unlock' && field(t("confirmNewPin"), confirmation, setConfirmation, false)}
      <p className="field-help" id={`${kind}-pin-help`}>{kind === 'unlock' ? t("enterSixDigitPin") : t("chooseSixDigitPin")}</p>
      {state.error && <p className="error-list" role="alert">{language === "en" ? state.error : t("unlockFailure")}</p>}
      {remaining > 0 && <p role="status">{t("retryIn", { count: remaining })}</p>}
      <div className="form-actions">
        <button className="primary" disabled={remaining > 0} type="submit">{state.busy ? t("verifying") : kind === 'setup' ? t("createPin") : kind === 'change' ? t("savePin") : t("unlock")}</button>
        {onCancel && <button type="button" onClick={onCancel}>{t("cancelPinChange")}</button>}
      </div>
    </fieldset>
  </form>;
}

export function AppUnlock({ children }: { children: ReactNode }) {
  const { t, language } = useAppLanguage();
  const [menuInstructionStart, menuInstructionEnd] = t("openMacPinMenu").split("{action}");
  const state = useUnlock();
  const opened = useRef(false);
  if (!state.covered) opened.current = true;
  useLayoutEffect(() => {
    const visibility = () => flushSync(() => appUnlock.setVisible(document.visibilityState === 'visible'));
    const hide = () => flushSync(() => appUnlock.setVisible(false));
    const channel=new BroadcastChannel('financial-life-app-access');
    const announce=(event:Event)=>channel.postMessage((event as CustomEvent).detail);
    channel.onmessage=event=>flushSync(()=>appUnlock.receiveNotification(event.data));
    const input=()=>{appUnlock.noteActivity();};
    const fragment=()=>void appUnlock.initialize();
    window.addEventListener('hashchange',fragment);
    window.addEventListener('app-access-notification',announce);
    document.addEventListener('pointerdown',input);document.addEventListener('keydown',input);
    const timer=window.setInterval(()=>{if(document.visibilityState!=='visible')return;if(['loading','error'].includes(appUnlock.snapshot().mode))void appUnlock.initialize();else void appUnlock.presence();},5000);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', visibility);

    appUnlock.initialize();
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', visibility);
      window.removeEventListener('hashchange',fragment);clearInterval(timer);channel.close();window.removeEventListener('app-access-notification',announce);document.removeEventListener('pointerdown',input);document.removeEventListener('keydown',input);
    };
  }, []);
  useEffect(() => {
    if (!state.covered) window.dispatchEvent(new Event('app-access-resumed'));
  }, [state.covered]);
  return <>
    {opened.current && <div hidden={state.covered} inert={state.covered} style={state.covered ? { display: 'none' } : undefined}>{children}</div>}
    {state.covered && <main className="app-unlock-shell">
      <div className="app-unlock-panel">
        <img className="brand-logo" src="/brand/vault-in-time-horizontal-graphite.svg" width="192" height="27" alt="Vault In Time" />
        <h1>{state.mode === 'setup' ? state.recoveryRequired ? t("resetYourPin") : t("createYourPin") : state.mode === 'error' ? t("appProtectionUnavailable") : state.mode === 'unlocked' ? t("vaultHidden") : t("unlockVault")}</h1>
        {state.lockPending ? <><p className="error-list" role="alert">{state.error && language === "en" ? state.error : t("confirmingLock")}</p><button onClick={() => void appUnlock.initialize()}>{t("retryLock")}</button></> : state.mode === 'loading' ? <p role="status">{t("loadingProtection")}</p>
          : state.mode === 'error' ? <><p className="error-list" role="alert">{language === "en" ? state.error : t("unlockFailure")}</p><button onClick={() => appUnlock.initialize()}>{t("retryProtection")}</button></>
          : state.mode === 'unlocked' ? <p>{t("returnToTab")}</p>
          : <>
            <p>{state.mode === 'setup' ? t("setPinBeforeOpening") : t("localRecordsLocked")}</p>
            {state.mode !== 'setup' || state.setupAuthorized
              ? <PinForm key={state.mode} kind={state.mode === 'setup' ? 'setup' : 'unlock'} />
              : <>
                {state.error && <p className="error-list" role="alert">{t("invalidSetupLink")}</p>}
                <p>{menuInstructionStart}<strong>{t(state.recoveryRequired ? "resetAppPin" : "setUpAppPin")}</strong>{menuInstructionEnd}</p>
              </>}
          </>}
        <AppLanguageControl />
        <p className="field-help app-unlock-help">{state.mode === 'setup' ? t("devicePinProtection") : t("forgotPin")}</p>
      </div>
    </main>}
  </>;
}

export function AppUnlockSettings() {
  const { t } = useAppLanguage();
  const state = useUnlock();
  const [changing, setChanging] = useState(false);
  useEffect(() => { if (state.covered) setChanging(false); }, [state.covered]);
  return <section aria-labelledby="app-unlock-heading">
    <h2 id="app-unlock-heading">{t("appUnlock")}</h2>
    <p>{t("pinTabPolicy")}</p>
    {changing ? <PinForm kind="change" onCancel={() => setChanging(false)} /> : <div className="form-actions">
      <button onClick={() => void appUnlock.lockAll()}>{t("lockNow")}</button>
      <button onClick={() => setChanging(true)}>{t("changePin")}</button>
    </div>}
    <p className="field-help">{t("sessionLockPolicy")}</p>
  </section>;
}
