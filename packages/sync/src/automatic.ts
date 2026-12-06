type AutomaticSyncReadiness = {
  pendingRevision: number;
  canAutoSync: boolean;
  canAutoSyncOnOpen: boolean;
  lastSyncAt: string | null;
};

export function isOpeningSyncDue(lastSyncAt: string | null, openedAt: number) {
  return lastSyncAt !== null && openedAt - Date.parse(lastSyncAt) > 30 * 60 * 1000;
}

export function scheduleAutomaticSync({ active, openedAt, ready, exchange }: {
  active: () => boolean;
  openedAt: () => number;
  ready: () => AutomaticSyncReadiness | null | Promise<AutomaticSyncReadiness | null>;
  exchange: (onOpen: boolean) => Promise<unknown>;
}) {
  let stopped = false;
  let retryAfter = 0;
  let retryDelay = 30000;
  let observed: { revision: number; opening: number } | null = null;
  let completedOpening: number | null = null;
  let timer = setTimeout(check, 3000);

  async function check() {
    try {
      const opening = openedAt();
      const status = active() ? await ready() : null;
      if (stopped || !status || !active() || openedAt() !== opening) {
        observed = null;
        return;
      }
      const onOpen = status.canAutoSyncOnOpen && completedOpening !== opening &&
        isOpeningSyncDue(status.lastSyncAt, opening);
      const revision = status.canAutoSync || onOpen ? status.pendingRevision : null;
      const settled = revision !== null && observed?.revision === revision && observed.opening === opening;
      observed = revision === null ? null : { revision, opening };
      if (!settled || Date.now() < retryAfter) return;
      try {
        await exchange(onOpen);
        if (onOpen) completedOpening = opening;
        retryAfter = 0;
        retryDelay = 30000;
        observed = null;
      } catch {
        retryAfter = Date.now() + retryDelay;
        retryDelay = Math.min(retryDelay * 2, 300000);
      }
    } catch {
      // The next check can read status again if the app loses access during a check.
    } finally {
      if (!stopped) timer = setTimeout(check, 3000);
    }
  }

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
