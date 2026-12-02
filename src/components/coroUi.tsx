/**
 * CoroVIST v5 shared cardiology UI primitives.
 *
 * Every screen composes these primitives so the entire cath lab feels calm, unified,
 * and legible across all 3 themes (`cath-dark`, `lab-light`, `precision-slate`).
 * Styling lives in `src/index.css` (`.cv-*` classes) and Tailwind semantic tokens
 * (`bg-canvas`, `bg-surface-1..3`, `text-ink-1..3`, `border-line`, `accent`, `warn`, `danger`, `info`).
 */
import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Palette, X } from 'lucide-react';
import {
  CORO_THEMES,
  CORO_THEME_ORDER,
  useCoroTheme,
  type CoroThemeId,
} from '../state/coroTheme';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/* -------------------------------------------------------------------------- */
/* Button                                                                      */
/* -------------------------------------------------------------------------- */

export type ButtonVariant =
  | 'secondary' // quiet filled button
  | 'primary' // single accent primary action on a screen / coach bar
  | 'ghost' // text-only top-bar / tertiary actions
  | 'on' // selected tool or active toggle
  | 'warn' // active X-ray beam, adenosine hyperemia, caution
  | 'danger' // quiet clinical alert / destructive
  | 'danger-solid'; // urgent alarm CTA (e.g. Deflate now, Seal leak)

export type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  secondary: '',
  primary: 'cv-btn-primary',
  ghost: 'cv-btn-ghost',
  on: 'cv-btn-on',
  warn: 'cv-btn-warn',
  danger: 'cv-btn-danger',
  'danger-solid': 'cv-btn-danger-solid',
};

const SIZE_CLASS: Record<ButtonSize, string> = {
  sm: 'cv-btn-sm',
  md: '',
  lg: 'cv-btn-lg',
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Leading icon element (16 px for md/lg, 14 px for sm). */
  icon?: React.ReactNode;
  /** Keyboard shortcut rendered as a crisp keycap after the label, e.g. `"X"`. */
  shortcut?: string;
  /** Coach highlight: gently pulses `.cv-next` to indicate the next control to press. */
  next?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, shortcut, next, className, children, type, ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      className={cx('cv-btn', VARIANT_CLASS[variant], SIZE_CLASS[size], next && 'cv-next', className)}
      {...rest}
    >
      {icon}
      {children}
      {shortcut ? <Kbd>{shortcut}</Kbd> : null}
    </button>
  );
});

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name and tooltip label. */
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function IconButton({
  label,
  variant = 'ghost',
  size = 'md',
  className,
  children,
  type,
  ...rest
}: IconButtonProps) {
  const dim = size === 'sm' ? 'w-7' : size === 'lg' ? 'w-11' : 'w-9';
  return (
    <button
      type={type ?? 'button'}
      aria-label={label}
      title={label}
      className={cx('cv-btn !px-0', dim, VARIANT_CLASS[variant], SIZE_CLASS[size], className)}
      {...rest}
    >
      {children}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Keycaps, Rich Hints, Chips & Section Labels                                 */
/* -------------------------------------------------------------------------- */

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return <kbd className={cx('cv-kbd', className)}>{children}</kbd>;
}

/**
 * Renders coach or help text containing bracketed keycaps such as `[W]`, `[X]`, `[Space]`, `[0]`.
 * Example: `<RichHint text="Hold [W] to cross the narrowing, or press [R] for roadmap." />`
 */
export function RichHint({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/(\[[^\]]{1,12}\])/g);
  return (
    <span className={className}>
      {parts.map((part, idx) =>
        /^\[[^\]]{1,12}\]$/.test(part) ? (
          <Kbd key={idx} className="mx-0.5">
            {part.slice(1, -1)}
          </Kbd>
        ) : (
          <React.Fragment key={idx}>{part}</React.Fragment>
        )
      )}
    </span>
  );
}

export type ChipTone = 'neutral' | 'accent' | 'warn' | 'danger' | 'info';

const CHIP_CLASS: Record<ChipTone, string> = {
  neutral: '',
  accent: 'cv-chip-accent',
  warn: 'cv-chip-warn',
  danger: 'cv-chip-danger',
  info: 'cv-chip-info',
};

/** Read-only status pill. Always pair colour with an icon or explicit clinical text. */
export function Chip({
  tone = 'neutral',
  icon,
  className,
  children,
  title,
}: {
  tone?: ChipTone;
  icon?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <span className={cx('cv-chip', CHIP_CLASS[tone], className)} title={title}>
      {icon}
      {children}
    </span>
  );
}

export function SectionLabel({
  children,
  className,
  right,
}: {
  children: React.ReactNode;
  className?: string;
  right?: React.ReactNode;
}) {
  if (right === undefined) return <div className={cx('cv-label', className)}>{children}</div>;
  return (
    <div className={cx('flex items-center justify-between gap-3', className)}>
      <span className="cv-label">{children}</span>
      <span className="cv-label min-w-0 truncate text-right">{right}</span>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Segmented Control                                                           */
/* -------------------------------------------------------------------------- */

export interface SegmentedOption<T extends string> {
  value: T;
  label: React.ReactNode;
  title?: string;
  disabled?: boolean;
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
  size = 'md',
  ariaLabel,
  fullWidth,
}: {
  value: T;
  options: ReadonlyArray<SegmentedOption<T>>;
  onChange: (value: T) => void;
  className?: string;
  size?: 'sm' | 'md';
  ariaLabel?: string;
  fullWidth?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cx('cv-seg', fullWidth && 'flex w-full', className)}
    >
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          title={opt.title}
          disabled={opt.disabled}
          aria-pressed={opt.value === value}
          onClick={() => onChange(opt.value)}
          className={cx(
            'cv-seg-item',
            size === 'sm' && '!h-[26px] !px-2.5 !text-12',
            fullWidth && 'flex-1'
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Switch Row & Slider Row                                                     */
/* -------------------------------------------------------------------------- */

export function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="cv-switch"
    />
  );
}

/** Labelled toggle row with optional one-line plain-English hint. */
export function SwitchRow({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <div className={cx('text-13 font-medium', disabled ? 'text-ink-3' : 'text-ink-1')}>
          {label}
        </div>
        {hint ? <div className="text-12 text-ink-3">{hint}</div> : null}
      </div>
      <Switch checked={checked} onChange={onChange} disabled={disabled} label={label} />
    </div>
  );
}

/**
 * Range slider with label and live readout. Blurs on release so global cath-lab
 * keyboard controls (`W`/`S`/`A`/`D`/`X`/`Space`) never get trapped in the input.
 */
export function SliderRow({
  label,
  valueLabel,
  value,
  min,
  max,
  step,
  onChange,
  disabled,
  className,
}: {
  label: string;
  valueLabel?: React.ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-2 flex items-center justify-between gap-3">
        <span className="text-13 text-ink-2">{label}</span>
        {valueLabel !== undefined ? (
          <span className="text-13 font-medium text-ink-1">{valueLabel}</span>
        ) : null}
      </span>
      <input
        type="range"
        className="cv-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={(e) => e.currentTarget.blur()}
        onKeyUp={(e) => {
          if (e.key === 'Escape') e.currentTarget.blur();
        }}
      />
    </label>
  );
}

/* -------------------------------------------------------------------------- */
/* Dialog                                                                      */
/* -------------------------------------------------------------------------- */

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Tailwind max-width class, e.g. `"max-w-2xl"`. */
  widthClass?: string;
  /** Footer bar pinned below the scrolling body. */
  footer?: React.ReactNode;
  /** Optional controls placed to the left of the close icon button. */
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  /** Set `false` when a parent already owns Escape handling. Default `true`. */
  closeOnEscape?: boolean;
  zClass?: string;
}

/** Centred modal dialog. Scrim click and Escape close it; body scrolls cleanly. */
export function Dialog({
  open,
  onClose,
  title,
  subtitle,
  widthClass = 'max-w-2xl',
  footer,
  headerRight,
  children,
  closeOnEscape = true,
  zClass = 'z-50',
}: DialogProps) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open || !closeOnEscape) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, closeOnEscape]);

  if (!open) return null;

  return (
    <div
      className={cx('cv-scrim fixed inset-0 flex items-center justify-center p-4 cv-fade', zClass)}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={cx(
          'cv-popover cv-rise flex max-h-[92vh] w-full flex-col overflow-hidden',
          widthClass
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 px-6 pb-3 pt-5">
          <div className="min-w-0">
            <h2 className="cv-title text-20">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-13 text-ink-2">{subtitle}</p> : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {headerRight}
            <IconButton label="Close" onClick={onClose}>
              <X className="h-4 w-4" />
            </IconButton>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5">{children}</div>
        {footer ? (
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-line px-6 py-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* CoroVIST Cardiac Emblem, Wordmark & Theme Switcher                          */
/* -------------------------------------------------------------------------- */

/** Crisp cardiac heart + coronary ECG pulse emblem rendered with theme semantic tokens. */
export function CoroMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cx('shrink-0', className)}
    >
      <rect width="32" height="32" rx="8" className="fill-surface-2 stroke-line" strokeWidth="1" />
      <path
        d="M16 25C10.6 20.6 6.8 16.6 6.8 12.4a5.0 5.0 0 0 1 9.2-2.8 5.0 5.0 0 0 1 9.2 2.8c0 4.2-3.8 8.2-9.2 12.6Z"
        className="stroke-ink-1/90"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M8.8 15.5h4l1.8-3.8 2.4 6.6 1.9-2.8h4.3"
        className="stroke-accent"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CoroWordmark({
  className,
  showTagline = false,
  tagline = 'Cardiac Cath Lab Simulator',
}: {
  className?: string;
  showTagline?: boolean;
  tagline?: string;
}) {
  return (
    <span className={cx('inline-flex items-center gap-2 select-none', className)}>
      <CoroMark size={24} />
      <span className="text-[16px] font-semibold tracking-tight text-ink-1">
        Coro<span className="text-accent">VIST</span>
      </span>
      {showTagline ? (
        <span className="hidden border-l border-line pl-2.5 text-12 text-ink-3 md:inline">
          {tagline}
        </span>
      ) : null}
    </span>
  );
}

/** Compact header dropdown for switching between the 3 cardiology console themes live. */
export function ThemeSwitcher({
  compact = false,
  align = 'right',
  className,
}: {
  compact?: boolean;
  align?: 'left' | 'right';
  className?: string;
}) {
  const [theme, setTheme] = useCoroTheme();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={cx('relative', className)}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Switch console appearance & typography"
        onClick={() => setOpen((v) => !v)}
        className={cx(
          'cv-btn',
          compact ? 'cv-btn-sm !px-2' : 'cv-btn-sm !h-8 !px-2.5',
          open && 'cv-btn-on'
        )}
      >
        <span className="inline-flex items-center" aria-hidden="true">
          <span
            className="h-2.5 w-2.5 rounded-full border border-line-strong"
            style={{ backgroundColor: theme.swatches[0] }}
          />
          <span
            className="-ml-1 h-2.5 w-2.5 rounded-full border border-line-strong"
            style={{ backgroundColor: theme.swatches[2] }}
          />
        </span>
        {compact ? (
          <Palette className="h-3.5 w-3.5 text-ink-2" aria-hidden="true" />
        ) : (
          <span className="text-12 font-medium text-ink-1">{theme.shortLabel}</span>
        )}
        <ChevronDown className="h-3.5 w-3.5 text-ink-3" aria-hidden="true" />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label="Select console theme"
          className={cx(
            'cv-popover cv-rise absolute top-full z-50 mt-1.5 w-[296px] p-1.5',
            align === 'right' ? 'right-0' : 'left-0'
          )}
        >
          <div className="flex items-center justify-between px-2.5 pb-1.5 pt-1 font-mono text-11 uppercase tracking-wider text-ink-3">
            <span>Console Theme</span>
            <span>{theme.fontSummary}</span>
          </div>
          <div className="space-y-0.5">
            {CORO_THEME_ORDER.map((id: CoroThemeId) => {
              const def = CORO_THEMES[id];
              const active = id === theme.id;
              return (
                <button
                  key={id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => {
                    setTheme(id);
                    setOpen(false);
                  }}
                  className={cx(
                    'flex w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left transition-colors',
                    active
                      ? 'bg-surface-3 text-ink-1'
                      : 'text-ink-2 hover:bg-surface-2 hover:text-ink-1'
                  )}
                >
                  <span className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
                    {def.swatches.map((hex, idx) => (
                      <span
                        key={idx}
                        className="h-4 w-2.5 border border-black/20 first:rounded-l-[2px] last:rounded-r-[2px]"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-13 font-medium text-ink-1">
                      {def.menuName}
                    </span>
                    <span className="block truncate text-11 text-ink-3">{def.menuHint}</span>
                  </span>
                  {active ? <Check className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" /> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Inline theme radio list designed for the `More → Settings` drawer. */
export function ThemePickerList() {
  const [theme, setTheme] = useCoroTheme();
  return (
    <div className="space-y-1.5" role="radiogroup" aria-label="Console theme">
      {CORO_THEME_ORDER.map((id) => {
        const def = CORO_THEMES[id];
        const active = id === theme.id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setTheme(id)}
            className={cx(
              'flex w-full cursor-pointer items-center gap-2.5 rounded-control border-0 px-2.5 py-2 text-left transition-colors',
              active
                ? 'bg-surface-3 text-ink-1 ring-[1.5px] ring-inset ring-accent/90'
                : 'bg-surface-2 text-ink-2 hover:bg-surface-3 hover:text-ink-1'
            )}
          >
            <span className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
              {def.swatches.map((hex, idx) => (
                <span
                  key={idx}
                  className="h-4 w-2.5 border border-black/20 first:rounded-l-[2px] last:rounded-r-[2px]"
                  style={{ backgroundColor: hex }}
                />
              ))}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-12 font-medium text-ink-1">{def.menuName}</span>
              <span className="block truncate text-11 text-ink-3">{def.fontSummary}</span>
            </span>
            {active ? <Check className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" /> : null}
          </button>
        );
      })}
    </div>
  );
}
