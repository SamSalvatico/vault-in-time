import { useEffect, useState } from "react";
import { useAppLanguage } from "./AppLanguage.tsx";

export function Confirmation({ message, dismiss }: {
  message: { key: "syncComplete" | "syncDataLoaded" };
  dismiss: () => void;
}) {
  const { t } = useAppLanguage();
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(dismiss, 5000);
    return () => window.clearTimeout(timer);
  }, [message, paused]);
  return <div className="app-confirmation" onMouseEnter={() => setPaused(true)}
    onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M5 12l5 5 9-10" />
    </svg>
    <span role="status">{t(message.key)}</span>
    <button aria-label={t("dismissNotification")} onClick={dismiss}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
        <path d="M6 6l12 12M6 18L18 6" />
      </svg>
    </button>
  </div>;
}

export function SyncIndicator({ syncing, onOpen }: { syncing: boolean; onOpen: () => void }) {
  const { t } = useAppLanguage();
  return <button type="button" className="sync-indicator" onClick={onOpen} aria-label={t(syncing ? "syncInProgress" : "syncReview")} title={t("openSync")}>
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={syncing ? "sync-rotate" : undefined}>
      <path d={syncing ? "M20 10a8.3 8.3 0 0 0-14-4L3.5 9m0-5v5h5M4 14a8.3 8.3 0 0 0 14 4l2.5-3m0 5v-5h-5" : "M12 3 2 21h20ZM12 10v4m0 3v.1"} />
    </svg>
    <span role="status">{t(syncing ? "syncInProgress" : "syncReview")}</span>
  </button>;
}
