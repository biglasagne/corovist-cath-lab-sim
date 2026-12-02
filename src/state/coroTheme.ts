/**
 * Live Nordic Theme Switcher for Vasa (Vasa Labs).
 *
 * Three switchable Vasa themes synced via `data-theme` on <html>:
 *   - `vasa-ice`      (Default) : Vasa Ice (Serene Nordic daylight · Midnight ink · Dark wells)
 *   - `vasa-midnight`           : Vasa Midnight (Deep Nordic navy cath-lab room · Glacier accent)
 *   - `vasa-graphite`           : Vasa Graphite (Neutral deep graphite · Glacier accent)
 */
import { useCallback, useSyncExternalStore } from 'react';

export type CoroThemeId = 'vasa-ice' | 'vasa-midnight' | 'vasa-graphite';
export type VasaThemeId = CoroThemeId;

export interface CoroThemeDefinition {
  id: CoroThemeId;
  /** Compact label shown in the top-bar theme button. */
  shortLabel: string;
  /** Full name shown in the theme picker menu & Settings drawer. */
  menuName: string;
  /** One-line ergonomic description for the picker. */
  menuHint: string;
  /** Outer chrome polarity; `.cv-well` imaging monitors always remain deep Midnight (#060d18). */
  polarity: 'dark' | 'light';
  /** Three-chip preview swatch [canvas, ink, accent]. */
  swatches: [string, string, string];
  /** Font pairing summary shown in the picker. */
  fontSummary: string;
  /** Browser `<meta name="theme-color">` value. */
  themeColor: string;
  /** Dynamic Vasa bifurcation SVG favicon data URL. */
  faviconHref: string;
}

export type VasaThemeDefinition = CoroThemeDefinition;

function encodeSvgDataUrl(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function makeVasaFavicon(bg: string, stroke: string): string {
  return encodeSvgDataUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
      `<rect width="64" height="64" rx="14" fill="${bg}"/>` +
      `<path d="M14 12 L32 52 L50 12 M41.5 31 L54 26" stroke="${stroke}" stroke-width="3.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<circle cx="54" cy="26" r="4.2" fill="#7fc8e8"/>` +
      `</svg>`
  );
}

export const CORO_THEME_ORDER: ReadonlyArray<CoroThemeId> = [
  'vasa-ice',
  'vasa-midnight',
  'vasa-graphite',
];

export const VASA_THEME_ORDER = CORO_THEME_ORDER;

export const CORO_THEMES: Record<CoroThemeId, CoroThemeDefinition> = {
  'vasa-ice': {
    id: 'vasa-ice',
    shortLabel: 'Vasa Ice',
    menuName: 'Vasa Ice',
    menuHint: 'Nordic daylight console · Midnight ink · Dark imaging wells',
    polarity: 'light',
    swatches: ['#eef3f6', '#0b1d33', '#7fc8e8'],
    fontSummary: 'Outfit + Geist Mono',
    themeColor: '#eef3f6',
    faviconHref: makeVasaFavicon('#eef3f6', '#0b1d33'),
  },
  'vasa-midnight': {
    id: 'vasa-midnight',
    shortLabel: 'Vasa Midnight',
    menuName: 'Vasa Midnight',
    menuHint: 'Deep Nordic navy cath-lab room · Glacier accent',
    polarity: 'dark',
    swatches: ['#0b1d33', '#eef3f6', '#7fc8e8'],
    fontSummary: 'Outfit + Geist Mono',
    themeColor: '#071321',
    faviconHref: makeVasaFavicon('#0b1d33', '#eef3f6'),
  },
  'vasa-graphite': {
    id: 'vasa-graphite',
    shortLabel: 'Vasa Graphite',
    menuName: 'Vasa Graphite',
    menuHint: 'Neutral deep graphite console · Glacier accent',
    polarity: 'dark',
    swatches: ['#0e0f12', '#eef3f6', '#7fc8e8'],
    fontSummary: 'Outfit + Geist Mono',
    themeColor: '#0e0f12',
    faviconHref: makeVasaFavicon('#0e0f12', '#eef3f6'),
  },
};

export const VASA_THEMES = CORO_THEMES;

export const DEFAULT_CORO_THEME_ID: CoroThemeId = 'vasa-ice';
export const DEFAULT_VASA_THEME_ID: CoroThemeId = DEFAULT_CORO_THEME_ID;
const STORAGE_KEY = 'vasa.theme.v1';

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

/** Sync `data-theme`, `<meta name="theme-color">`, and favicon with the selected Vasa theme. */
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

export const useVasaTheme = useCoroTheme;
