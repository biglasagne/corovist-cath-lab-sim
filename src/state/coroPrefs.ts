/**
 * Persisted workspace preferences for CoroVIST v5.
 * Stored under `corovist.prefs.v5` and shared across components via useSyncExternalStore.
 */
import { useCallback, useSyncExternalStore } from 'react';

export interface CoroPrefs {
  /** False until the first-time user dismisses the welcome banner or starts a case. */
  welcomed: boolean;
  /** Calm minimal X-ray HUD by default; true shows extra fluoroscopy dose, kVp/mA & timing readouts. */
  detailedHud: boolean;
  /** Default false; true reveals the speed lever, fine ±2 mm step buttons & manual X-ray pedal [Space]. */
  precisionControls: boolean;
  /** Show 4D SCCT coronary segment labels (pLAD, OM1, mRCA…) on the angiogram & 3D heart. */
  showScctLabels: boolean;
  /** Show anatomical callout pins (landing zones, calcium rings, high-takeoff bends). */
  showCalloutPins: boolean;
  /** Render translucent 3D myocardial chambers & great vessels in the Heart 3D companion view. */
  showMyocardium: boolean;
  /** Animate diastolic coronary blood-flow / contrast stream particles in 3D. */
  showFlow: boolean;
}

export const DEFAULT_CORO_PREFS: CoroPrefs = {
  welcomed: false,
  detailedHud: false,
  precisionControls: false,
  showScctLabels: true,
  showCalloutPins: true,
  showMyocardium: true,
  showFlow: true,
};

const STORAGE_KEY = 'corovist.prefs.v5';

function loadCoroPrefs(): CoroPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CORO_PREFS;
    const parsed = JSON.parse(raw) as Partial<CoroPrefs>;
    return {
      welcomed:
        typeof parsed.welcomed === 'boolean' ? parsed.welcomed : DEFAULT_CORO_PREFS.welcomed,
      detailedHud:
        typeof parsed.detailedHud === 'boolean'
          ? parsed.detailedHud
          : DEFAULT_CORO_PREFS.detailedHud,
      precisionControls:
        typeof parsed.precisionControls === 'boolean'
          ? parsed.precisionControls
          : DEFAULT_CORO_PREFS.precisionControls,
      showScctLabels:
        typeof parsed.showScctLabels === 'boolean'
          ? parsed.showScctLabels
          : DEFAULT_CORO_PREFS.showScctLabels,
      showCalloutPins:
        typeof parsed.showCalloutPins === 'boolean'
          ? parsed.showCalloutPins
          : DEFAULT_CORO_PREFS.showCalloutPins,
      showMyocardium:
        typeof parsed.showMyocardium === 'boolean'
          ? parsed.showMyocardium
          : DEFAULT_CORO_PREFS.showMyocardium,
      showFlow:
        typeof parsed.showFlow === 'boolean' ? parsed.showFlow : DEFAULT_CORO_PREFS.showFlow,
    };
  } catch {
    return DEFAULT_CORO_PREFS;
  }
}

let currentPrefs: CoroPrefs =
  typeof window === 'undefined' ? DEFAULT_CORO_PREFS : loadCoroPrefs();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCoroPrefs(): CoroPrefs {
  return currentPrefs;
}

export function setCoroPrefs(patch: Partial<CoroPrefs>): void {
  const next: CoroPrefs = { ...currentPrefs, ...patch };
  // Skip notification when nothing changed
  const unchanged = (Object.keys(DEFAULT_CORO_PREFS) as Array<keyof CoroPrefs>).every(
    (k) => next[k] === currentPrefs[k]
  );
  if (unchanged) return;
  currentPrefs = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable
  }
  listeners.forEach((listener) => listener());
}

export function resetCoroPrefs(): void {
  setCoroPrefs(DEFAULT_CORO_PREFS);
}

/** React hook: `const [prefs, updatePrefs] = useCoroPrefs();` */
export function useCoroPrefs(): [CoroPrefs, (patch: Partial<CoroPrefs>) => void] {
  const prefs = useSyncExternalStore(subscribe, getCoroPrefs, () => DEFAULT_CORO_PREFS);
  const update = useCallback((patch: Partial<CoroPrefs>) => setCoroPrefs(patch), []);
  return [prefs, update];
}
