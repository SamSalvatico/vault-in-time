export type UnlockResult = { success: true } | { success: false; needsDeviceSecurity: boolean };
export type UnlockPorts = {
  readEnabled(): Promise<boolean>;
  writeEnabled(enabled: boolean): Promise<void>;
  authenticate(promptMessage?: string): Promise<UnlockResult>;
  setCaptureBlocked(blocked: boolean): Promise<void>;
  now(): number;
};
export type UnlockSnapshot = {
  ready: boolean;
  enabled: boolean;
  locked: boolean;
  covered: boolean;
  foreground: boolean;
  busy: boolean;
  needsDeviceSecurity: boolean;
  error: string;
};
export type AppUnlock = ReturnType<typeof createAppUnlock>;

/** Device-local access policy. Financial screens stay mounted behind the cover. */
export function createAppUnlock(ports: UnlockPorts, prompt?: () => string) {
  let state: UnlockSnapshot = {
    ready: false, enabled: true, locked: true, covered: true, foreground: true,
    busy: false, needsDeviceSecurity: false, error: '',
  };
  let focused = true, disposed = false;
  let backgroundAt: number | null = null;
  let authenticating = false;
  let changingPolicy = false;
  let recoveryPolicy: boolean | null = null;
  const listeners = new Set<() => void>();
  function update(change: Partial<UnlockSnapshot> = {}) {
    if (disposed) return;
    state = { ...state, ...change };
    state.covered = !state.ready || changingPolicy || !state.foreground || !focused || (state.enabled && state.locked);
    listeners.forEach(listener => listener());
  }
  async function verify() {
    authenticating = true;
    update({ locked: true, error: '', needsDeviceSecurity: false });
    try {
      const result = await ports.authenticate(prompt?.());
      if (disposed) return false;
      if (!result.success) {
        update({ needsDeviceSecurity: result.needsDeviceSecurity, error: result.needsDeviceSecurity
          ? 'Set up a screen lock in Android settings, then retry.'
          : 'Verification did not finish. Unlock to try again.' });
        return false;
      }
      // The credential activity can outlast the timeout and return after its reply.
      // Start a new absence interval here; never count time spent authenticating.
      backgroundAt = state.foreground ? null : ports.now();
      update({ locked: false });
      return true;
    } catch {
      update({ error: 'Could not verify with Android. Unlock to try again.' });
      return false;
    } finally {
      authenticating = false;
    }
  }
  return {
    snapshot: () => state,
    subscribe(listener: () => void) {
      if (!disposed) listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async initialize() {
      if (disposed || state.busy || state.ready) return;
      update({ busy: true, error: '' });
      try {
        // A failed policy transaction can leave an ambiguous value in storage.
        // Repair the prior policy before trusting storage again in this session.
        const enabled = recoveryPolicy ?? await ports.readEnabled();
        if (disposed) return;
        if (recoveryPolicy !== null) await ports.writeEnabled(enabled);
        if (disposed) return;
        await ports.setCaptureBlocked(enabled);
        recoveryPolicy = null;
        update({ ready: true, enabled, locked: enabled });
      } catch {
        update({ ready: false, error: 'Could not load app protection. Retry to keep your records protected.' });
      } finally { update({ busy: false }); }
    },
    setForeground(active: boolean) {
      if (disposed || active === state.foreground) return;
      let locked = state.locked;
      if (!active) backgroundAt = ports.now();
      else {
        const expired = backgroundAt !== null && ports.now() - backgroundAt >= 30_000;
        backgroundAt = null;
        if (state.enabled && expired && !authenticating) locked = true;
      }
      update({ foreground: active, locked });
    },
    setFocused(value: boolean) { focused = value; update(); },
    async unlock() {
      if (disposed || !state.ready || state.busy || !state.foreground || !focused || !state.enabled || !state.locked) return;
      update({ busy: true });
      await verify();
      update({ busy: false });
    },
    async setEnabled(enabled: boolean) {
      if (disposed || !state.ready || state.busy || !state.foreground || !focused || enabled === state.enabled) return;
      const previous = state.enabled;
      changingPolicy = true;
      update({ busy: true, error: '' });
      try {
        if (!await verify()) return;
        if (disposed) return;
        try {
          if (enabled) await ports.setCaptureBlocked(true);
          if (disposed) return;
          await ports.writeEnabled(enabled);
          if (disposed) return;
          if (!enabled) await ports.setCaptureBlocked(false);
          update({ enabled, locked: false });
        } catch {
          // A rejected write may already have reached storage. Restore both ports.
          recoveryPolicy = previous;
          let restored = true;
          try { await ports.writeEnabled(previous); } catch { restored = false; }
          try { await ports.setCaptureBlocked(previous); } catch { restored = false; }
          if (restored) recoveryPolicy = null;
          update({ ready: restored, enabled: previous, locked: previous,
            error: 'Could not save app protection. The change was not applied. Retry.' });
        }
      } finally { changingPolicy = false; update({ busy: false }); }
    },
    dispose() { disposed = true; listeners.clear(); },
  };
}
