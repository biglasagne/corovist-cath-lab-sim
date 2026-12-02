/**
 * Shared UI & Coach contract types for CoroVIST v5 (Interventional Cardiology).
 * Keeps the pure cardiology coach engine (`src/engine/cardiacCoach.ts`) decoupled from React.
 */
import type { AuxPanelMode, PciDeviceId } from '../types/coronary';

export type CardiacCoachTone =
  | 'step'
  | 'working'
  | 'caution'
  | 'alarm'
  | 'success'
  | 'demo'
  | 'exam'
  | 'guide';

/** Controls in the Cath Lab dock or viewport that the coach can highlight with `.cv-next`. */
export type CardiacCoachTarget =
  | `device:${PciDeviceId}`
  | 'advance'
  | 'retract'
  | 'steerLeft'
  | 'steerRight'
  | 'cine'
  | 'roadmap'
  | 'contrast'
  | 'xray'
  | 'ifr'
  | 'adenosine'
  | 'nitro'
  | 'defer'
  | 'inflate'
  | 'deflate'
  | 'indeflator'
  | 'ivus'
  | 'oct'
  | 'stentboost';

/** One-click actions the CardiacCoachBar primary/secondary CTA can trigger. */
export type CardiacCoachActionId =
  | `select:${PciDeviceId}`
  | 'run_cine'
  | 'toggle_roadmap'
  | 'measure_ifr'
  | 'give_adenosine'
  | 'give_nitro'
  | 'defer_omt'
  | 'pull_guide_back'
  | 'inflate_nominal'
  | 'inflate_high_nc'
  | 'inflate_tamponade'
  | 'deflate_balloon'
  | 'open_ivus'
  | 'open_oct'
  | 'open_stentboost'
  | 'open_results'
  | 'stop_demo';

export interface CardiacCoachAction {
  id: CardiacCoachActionId;
  label: string;
  shortcut?: string;
}

export interface CardiacCoachState {
  tone: CardiacCoachTone;
  /** Zero-based step index for guided procedures, or null during alarms/exam/demo/complete. */
  stepIndex: number | null;
  stepCount: number;
  /** High-level 5-pill phase index (0..4) for the minimalist top stepper. */
  phaseIndex: number;
  /** Short, plain-English headline for cardiology trainees & newcomers. */
  title: string;
  /** 1–2 line plain-English clinical rationale + bracketed key hints like [W], [X], [E]. */
  body: string;
  /** Optional single primary CTA button. */
  action?: CardiacCoachAction;
  /** Optional quiet secondary CTA (e.g. "Inspect on IVUS", "Open StentBoost"). */
  secondaryAction?: CardiacCoachAction;
  /** Dock controls to highlight with `.cv-next` when manual movement or pressure is needed. */
  highlight: CardiacCoachTarget[];
  /** Optional 0..1 progress bar (e.g. during cine/adenosine/tamponade). */
  progress?: number;
  /** True for dismissible non-critical notices. */
  dismissible?: boolean;
}

export type CathMoreTab = 'views' | 'imaging' | 'training' | 'settings';

export type CasePrepTab = 'briefing' | 'ct_audit' | 'scores';

export type AuxCompanionView = AuxPanelMode;
