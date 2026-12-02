/**
 * Live Cardiology Theme Switcher for CoroVIST v5.
 *
 * Three purposeful cardiac cath-lab themes switched via `data-theme` on <html>:
 *   - `cath-dark`       (Default) : Cath Lab Dark (Graphite & Mint-Teal · Geist Variable)
 *   - `lab-light`                 : Bright Clinic (Silver-Chrome Light · Geist Variable)
 *   - `precision-slate`           : Precision Console (Vulcanite & Glacier · Barlow + IBM Plex Mono)
 */
import { useCallback, useSyncExternalStore } from 'react';

export type CoroThemeId = 'cath-dark' | 'lab-light' | 'precision-slate';

export interface CoroThemeDefinition {
  id: CoroThemeId;
  /** Compact label shown in the top-bar theme button. */
  shortLabel: string;
  /** Full name shown in the theme picker menu & Settings drawer. */
  menuName: string;
  /** One-line ergonomic description for the picker. */
  menuHint: string;
  /** Outer chrome polarity; `.cv-well` imaging monitors always remain dark/high-contrast. */
  polarity: 'dark' | 'light';
  /** Three-chip preview swatch [canvas, ink, accent]. */
  swatches: [string, string, string];
  /** Font pairing summary shown in the picker. */
  fontSummary: string;
  /** Browser `<meta name="theme-color">` value. */
  themeColor: string;
  /** Dynamic cardiac SVG favicon data URL. */
  faviconHref: string;
}

function encodeSvgDataUrl(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function makeCardiacFavicon(bg: string, heartStroke: string, pulseStroke: string): string {
  return encodeSvgDataUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">` +
      `<rect width="32" height="32" rx="8" fill="${bg}"/>` +
      `<path d="M16 25.5C10.4 20.9 6.5 16.7 6.5 12.2a5.2 5.2 0 0 1 9.5-3 5.2 5.2 0 0 1 9.5 3c0 4.5-3.9 8.7-9.5 13.3Z" fill="none" stroke="${heartStroke}" stroke-width="1.9" stroke-linejoin="round"/>` +
      `<path d="M9 15.5h3.8l1.9-3.8 2.4 6.6 1.9-2.8H23" fill="none" stroke="${pulseStroke}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>` +
      `</svg>`
  );
}

export const CORO_THEME_ORDER: ReadonlyArray<CoroThemeId> = [
  'cath-dark',
  'lab-light',
  'precision-slate',
];

export const CORO_THEMES: Record<CoroThemeId, CoroThemeDefinition> = {
  'cath-dark': {
    id: 'cath-dark',
    shortLabel: 'Cath Dark',
    menuName: 'Cath Lab Dark',
    menuHint: 'Deep graphite console · Mint-teal accent · Geist',
    polarity: 'dark',
    swatches: ['#0e0f11', '#eef1f4', '#4fd1b5'],
    fontSummary: 'Geist + Geist Mono',
    themeColor: '#0e0f11',
    faviconHref: makeCardiacFavicon('#0e0f11', '#eef1f4', '#4fd1b5'),
  },
  'lab-light': {
    id: 'lab-light',
    shortLabel: 'Bright Clinic',
    menuName: 'Bright Clinic (Light)',
    menuHint: 'Clean daylight console with dark X-ray & 3D wells · Geist',
    polarity: 'light',
    swatches: ['#eaedf1', '#12161c', '#0f8a74'],
    fontSummary: 'Geist + Geist Mono',
    themeColor: '#eaedf1',
    faviconHref: makeCardiacFavicon('#eaedf1', '#12161c', '#0f8a74'),
  },
  'precision-slate': {
    id: 'precision-slate',
    shortLabel: 'Precision',
    menuName: 'Precision Console',
    menuHint: 'Vulcanite dark chassis · Glacier accent · Barlow DIN',
    polarity: 'dark',
    swatches: ['#0e0f12', '#eef3f6', '#5bb6df'],
    fontSummary: 'Barlow + IBM Plex Mono',
    themeColor: '#0e0f12',
    faviconHref: makeCardiacFavicon('#0e0f12', '#eef3f6', '#5bb6df'),
  },
};

export const DEFAULT_CORO_THEME_ID: CoroThemeId = 'cath-dark';
const STORAGE_KEY = 'corovist.theme.v5';

function isCoroThemeId(value: unknown): value is CoroThemeId {
  return typeof value === 'string' && value in CORO_THEMES;
}

function loadThemeId(): CoroThemeId {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (isCoroThemeId(raw)) return raw;
  } catch {
    // Storage unavailable (private browsing / sandbox)
  }
  return DEFAULT_CORO_THEME_ID;
}

let currentThemeId: CoroThemeId =
  typeof window === 'undefined' ? DEFAULT_CORO_THEME_ID : loadThemeId();
const listeners = new Set<() => void>();

/** Sync `data-theme`, `<meta name="theme-color">`, and favicon with the selected theme. */
export function applyCoroThemeToDocument(themeId: CoroThemeId): void {
  if (typeof document === 'undefined') return;
  const def = CORO_THEMES[themeId];
  document.documentElement.setAttribute('data-theme', themeId);

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', def.themeColor);

  let link = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    document.head.appendChild(link);
  }
  link.href = def.faviconHref;
}

if (typeof document !== 'undefined') {
  applyCoroThemeToDocument(currentThemeId);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCoroThemeId(): CoroThemeId {
  return currentThemeId;
}

export function getCoroTheme(): CoroThemeDefinition {
  return CORO_THEMES[currentThemeId];
}

export function setCoroThemeId(next: CoroThemeId): void {
  if (!isCoroThemeId(next) || next === currentThemeId) return;
  currentThemeId = next;
  applyCoroThemeToDocument(next);
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Storage unavailable
  }
  listeners.forEach((listener) => listener());
}

/** React hook: `const [theme, setTheme] = useCoroTheme();` */
export function useCoroTheme(): [CoroThemeDefinition, (id: CoroThemeId) => void] {
  const id = useSyncExternalStore(subscribe, getCoroThemeId, () => DEFAULT_CORO_THEME_ID);
  const update = useCallback((nextId: CoroThemeId) => setCoroThemeId(nextId), []);
  return [CORO_THEMES[id], update];
}
