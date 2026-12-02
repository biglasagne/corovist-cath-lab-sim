/**
 * Vasa Calm Cath Lab Procedure Screen.
 *
 * Top to bottom:
 *   1. Minimalist 52 px Vasa top bar (Back to Cases · Vasa mark · Case · active-only Stepper · Time/Dye · Theme/Audio/Help/More/Finish)
 *   2. Monitor bay (Left: dark Real-CT Fluoroscopy + sleek Mac-Lab strip; Right: crisp companion card with dark 3D Heart / IVUS / OCT / StentBoost well; plus 380 px Vasa Controls drawer)
 *   3. Optional 15 fps Cine Replay bar (progressively disclosed only while replaying)
 *   4. CardiacCoachBar (the single plain-English "what to do next" guidance surface)
 *   5. Calm 3-group CathLabDeck (Equipment · Move & Steer · Actions + contextual Balloon pressure)
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AuxPanelMode,
  CardiacCArmAngles,
  CardiacCase,
  CardiacInputs,
  CardiacSimulationState,
  CardiacWarning,
  PciDeviceId,
} from '../types/coronary';
import {
  CARDIAC_DEFER_PHASE_LABELS,
  CARDIAC_PHASE_LABELS,
  getCardiacCasePlainCopy,
} from '../data/cardiacGlossary';
import { computeCardiacCoach } from '../engine/cardiacCoach';
import {
  administerCoronaryDrug,
  deferPciWithOmt,
  equalizePressureWire,
  rotateActivePciTorque,
  setActivePciDevice,
  setIndeflatorTargetAtm,
  stepCardiacAutopilot,
  stepCardiacSimulation,
  triggerCardiacComplicationDrill,
} from '../engine/pciPhysics';
import { useCoroPrefs } from '../state/coroPrefs';
import type {
  CardiacCoachActionId,
  CardiacCoachState,
  CathMoreTab,
} from './procedureTypes';
import { CardiacFluoroViewport } from './CardiacFluoroViewport';
import { MacLabMonitor } from './MacLabMonitor';
import { CathLabDeck } from './CathLabDeck';
import { BeatingHeart3D } from './BeatingHeart3D';
import { IvusOctViewer } from './IvusOctViewer';
import { StentBoostViewer } from './StentBoostViewer';
import { CardiacCoachBar } from './CardiacCoachBar';
import { CathMorePanel, type CardiacDrillKind } from './CathMorePanel';
import {
  Button,
  Chip,
  CoroMark,
  IconButton,
  Segmented,
  ThemeSwitcher,
  cx,
} from './coroUi';

export interface CardiacAudioHandle {
  readonly enabled: boolean;
  setEnabled: (on: boolean) => void;
  unlock: () => void;
  update: (simState: CardiacSimulationState, nowMs?: number) => void;
  playEventCue: (kind: 'milestone' | 'warning' | 'critical') => void;
  dispose: () => void;
}

export interface CathLabSuiteProps {
  cardiacCase: CardiacCase;
  simState: CardiacSimulationState;
  onSimStateChange: (next: CardiacSimulationState) => void;
  onResetCase: () => void;
  onOpenDebrief: () => void;
  onOpenHelp: () => void;
  onBackToCases: () => void;
  audioEnabled: boolean;
  onToggleAudio: () => void;
  autoStartDemo?: boolean;
  onClearAutoStartDemo?: () => void;
  audioEngine?: CardiacAudioHandle | null;
  onToggleExamMode?: () => void;
  onTimelineSample?: (state: CardiacSimulationState) => void;
  onCaptureKeyframe?: (kind: 'baseline' | 'final' | 'stentboost', dataUrl: string) => void;
}

const KEY_TO_DEVICE: Record<string, PciDeviceId> = {
  '1': 'guide',
  '2': 'wire',
  '3': 'balloon',
  '4': 'stent',
  '5': 'nc_balloon',
};

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function PhaseStepper({
  labels,
  coach,
}: {
  labels: ReadonlyArray<string>;
  coach: CardiacCoachState;
}) {
  const allDone = coach.tone === 'success';
  const currentIdx = Math.max(0, Math.min(labels.length - 1, coach.phaseIndex));

  return (
    <nav aria-label="Procedure progress" className="hidden shrink-0 items-center gap-1 lg:flex">
      {labels.map((label, idx) => {
        const done = allDone || idx < currentIdx;
        const active = !allDone && idx === currentIdx;
        return (
          <React.Fragment key={label}>
            <span
              title={`Step ${idx + 1}: ${label}${done ? ' (completed)' : active ? ' (current)' : ''}`}
              className={cx(
                'inline-flex shrink-0 items-center gap-1.5 rounded-full text-12 whitespace-nowrap transition-colors',
                active
                  ? 'bg-surface-2 pl-1 pr-2.5 py-0.5 font-medium text-ink-1 ring-1 ring-inset ring-line-strong'
                  : 'p-0.5'
              )}
            >
              <span
                className={cx(
                  'flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full font-mono text-11',
                  done
                    ? 'bg-accent/20 text-accent'
                    : active
                      ? 'bg-accent text-on-accent font-semibold'
                      : 'bg-surface-2 text-ink-3'
                )}
              >
                {done ? <Check className="h-3 w-3" aria-hidden="true" /> : idx + 1}
              </span>
              {active ? <span>{label}</span> : null}
            </span>
            {idx < labels.length - 1 ? (
              <span
                aria-hidden="true"
                className={cx('h-px w-2 shrink-0', done ? 'bg-accent/50' : 'bg-line')}
              />
            ) : null}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

export const CathLabSuite: React.FC<CathLabSuiteProps> = ({
  cardiacCase,
  simState,
  onSimStateChange,
  onResetCase,
  onOpenDebrief,
  onOpenHelp,
  onBackToCases,
  audioEnabled,
  onToggleAudio,
  autoStartDemo = false,
  onClearAutoStartDemo,
  audioEngine,
  onToggleExamMode,
  onTimelineSample,
  onCaptureKeyframe,
}) => {
  const [prefs, updatePrefs] = useCoroPrefs();
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreTab, setMoreTab] = useState<CathMoreTab>('views');

  // 15 fps Cine Ring-Buffer Replay state (progressively disclosed once >= 3 frames captured)
  const [cineFrames, setCineFrames] = useState<string[]>([]);
  const [cineReplayIdx, setCineReplayIdx] = useState<number | null>(null);
  const [cinePlaying, setCinePlaying] = useState(false);
  const cineReplayIdxRef = useRef<number | null>(null);
  cineReplayIdxRef.current = cineReplayIdx;

  // Live transient warning / milestone notice surfaced through CardiacCoachBar
  const [activeAlert, setActiveAlert] = useState<CardiacWarning | null>(null);
  const seenWarningIdsRef = useRef<Set<string>>(new Set());
  const alertTimerRef = useRef<number | null>(null);

  const dismissAlert = useCallback(() => {
    if (alertTimerRef.current !== null) {
      window.clearTimeout(alertTimerRef.current);
      alertTimerRef.current = null;
    }
    setActiveAlert(null);
  }, []);

  // Refs for jitter-free 60 fps simulation loop
  const simStateRef = useRef<CardiacSimulationState>(simState);
  simStateRef.current = simState;

  const cardiacCaseRef = useRef<CardiacCase>(cardiacCase);
  cardiacCaseRef.current = cardiacCase;

  const onSimStateChangeRef = useRef(onSimStateChange);
  onSimStateChangeRef.current = onSimStateChange;

  const audioEngineRef = useRef<CardiacAudioHandle | null>(audioEngine ?? null);
  audioEngineRef.current = audioEngine ?? null;

  const onTimelineSampleRef = useRef(onTimelineSample);
  onTimelineSampleRef.current = onTimelineSample;

  const onCaptureKeyframeRef = useRef(onCaptureKeyframe);
  onCaptureKeyframeRef.current = onCaptureKeyframe;

  const precisionRef = useRef<boolean>(prefs.precisionControls);
  precisionRef.current = prefs.precisionControls;

  // Live continuous operator inputs
  const keysRef = useRef<Set<string>>(new Set());
  const deckAdvanceSpeedRef = useRef<number>(0);
  const deckTorqueSpeedRef = useRef<number>(0);
  const deckInjectingRef = useRef<boolean>(false);
  const deckPedalRef = useRef<boolean>(false);
  const pendingCineRef = useRef<boolean>(false);
  const cineAutoInjectSecRef = useRef<number>(0);
  const prevCineRunsRef = useRef<number>(simState.metrics.cineRunsCount);

  const isExam = Boolean(simState.examMode);

  const exitCineReplay = useCallback(() => {
    if (cineReplayIdxRef.current !== null) {
      setCinePlaying(false);
      setCineReplayIdx(null);
    }
  }, []);

  const mutateState = useCallback(
    (
      updater: (prev: CardiacSimulationState) => CardiacSimulationState,
      disableAutopilot = false
    ) => {
      let base = simStateRef.current;
      if (disableAutopilot && base.autopilotActive) {
        base = { ...base, autopilotActive: false, autopilotPhase: 'Manual Control' };
      }
      const next = updater(base);
      simStateRef.current = next;
      onSimStateChangeRef.current(next);
    },
    []
  );

  // Immediately kick off Auto Demo when launched via "▷ Watch demo" on the Cases screen
  useEffect(() => {
    if (!autoStartDemo) return;
    if (!simStateRef.current.examMode && !simStateRef.current.autopilotActive) {
      mutateState((s) => ({
        ...s,
        autopilotActive: true,
        autopilotPhase: 'Starting Autonomous PCI Demo…',
      }));
    }
    onClearAutoStartDemo?.();
  }, [autoStartDemo, mutateState, onClearAutoStartDemo]);

  // Reset transient buffers when switching case
  useEffect(() => {
    keysRef.current.clear();
    deckAdvanceSpeedRef.current = 0;
    deckTorqueSpeedRef.current = 0;
    deckInjectingRef.current = false;
    deckPedalRef.current = false;
    pendingCineRef.current = false;
    cineAutoInjectSecRef.current = 0;
    prevCineRunsRef.current = 0;
    setCineFrames([]);
    setCineReplayIdx(null);
    setCinePlaying(false);
    seenWarningIdsRef.current.clear();
    dismissAlert();
  }, [cardiacCase.id, dismissAlert]);

  useEffect(() => {
    return () => {
      if (alertTimerRef.current !== null) window.clearTimeout(alertTimerRef.current);
    };
  }, []);

  // Surface new warnings & trigger cath-lab audio chimes
  useEffect(() => {
    const warnings = simState.metrics.warnings;
    if (warnings.length === 0) {
      seenWarningIdsRef.current.clear();
      dismissAlert();
      return;
    }
    const unseen: CardiacWarning[] = [];
    for (const w of warnings) {
      if (!seenWarningIdsRef.current.has(w.id)) {
        seenWarningIdsRef.current.add(w.id);
        unseen.push(w);
      }
    }
    if (unseen.length === 0) return;

    const rank = (s: CardiacWarning['severity']) =>
      s === 'critical' ? 3 : s === 'warning' ? 2 : 1;
    let chosen = unseen[unseen.length - 1];
    for (let i = unseen.length - 2; i >= 0; i--) {
      if (rank(unseen[i].severity) > rank(chosen.severity)) {
        chosen = unseen[i];
      }
    }

    const audio = audioEngineRef.current;
    if (audio) {
      if (chosen.severity === 'critical') audio.playEventCue('critical');
      else if (chosen.severity === 'warning') audio.playEventCue('warning');
      else audio.playEventCue('milestone');
    }

    if (alertTimerRef.current !== null) window.clearTimeout(alertTimerRef.current);
    setActiveAlert(chosen);
    alertTimerRef.current = window.setTimeout(() => {
      alertTimerRef.current = null;
      setActiveAlert(null);
    }, 5500);
  }, [simState.metrics.warnings, dismissAlert]);

  // Smooth 15 fps Cine Replay timer (67 ms/frame)
  useEffect(() => {
    if (cineReplayIdx === null || !cinePlaying || cineFrames.length === 0) return;
    const total = cineFrames.length;
    const id = window.setInterval(() => {
      setCineReplayIdx((cur) => (cur === null ? null : (cur + 1) % total));
    }, 67);
    return () => window.clearInterval(id);
  }, [cineReplayIdx, cinePlaying, cineFrames.length]);

  /* ---------------------------------------------------------------------- */
  /* Discrete Clinical Handlers                                              */
  /* ---------------------------------------------------------------------- */

  const handleSelectDevice = useCallback(
    (deviceId: PciDeviceId) => {
      mutateState((s) => setActivePciDevice(s, deviceId), true);
    },
    [mutateState]
  );

  const handleStepAdvanceMm = useCallback(
    (deltaMm: number) => {
      exitCineReplay();
      mutateState((s) => {
        const dt = 0.14;
        const inputs: CardiacInputs = {
          advanceSpeedMmPerSec: deltaMm / dt,
          torqueDeltaDeg: 0,
          fluoroPedalDown: true,
          injectingContrast: false,
          cineRequested: false,
          targetPressureAtm: null,
        };
        return stepCardiacSimulation(s, cardiacCaseRef.current, inputs, dt);
      }, true);
    },
    [exitCineReplay, mutateState]
  );

  const handleRotateTorqueDelta = useCallback(
    (deltaDeg: number) => {
      mutateState(
        (s) => rotateActivePciTorque(s, cardiacCaseRef.current.graph, deltaDeg),
        true
      );
    },
    [mutateState]
  );

  const handleSetIndeflatorAtm = useCallback(
    (targetAtm: number) => {
      exitCineReplay();
      mutateState((s) => setIndeflatorTargetAtm(s, targetAtm), true);
    },
    [exitCineReplay, mutateState]
  );

  const handleStepIndeflatorAtm = useCallback(
    (deltaAtm: number) => {
      exitCineReplay();
      mutateState((s) => {
        const nextAtm = Math.max(
          0,
          Math.min(22, Math.round(s.coaxial.indeflator.targetAtm + deltaAtm))
        );
        return setIndeflatorTargetAtm(s, nextAtm);
      }, true);
    },
    [exitCineReplay, mutateState]
  );

  const handleEqualizeWire = useCallback(() => {
    mutateState((s) => equalizePressureWire(s), true);
  }, [mutateState]);

  const handleAdministerDrug = useCallback(
    (drug: 'ntg' | 'adenosine') => {
      mutateState((s) => administerCoronaryDrug(s, drug).state, true);
    },
    [mutateState]
  );

  const handleDeferPciOmt = useCallback(() => {
    mutateState((s) => deferPciWithOmt(s), true);
  }, [mutateState]);

  const handleTriggerCine = useCallback(() => {
    exitCineReplay();
    pendingCineRef.current = true;
    cineAutoInjectSecRef.current = 2.2;
    setCineFrames([]);
    mutateState((s) => ({ ...s, fluoroMode: 'cine' }), false);
  }, [exitCineReplay, mutateState]);

  const handleToggleRoadmap = useCallback(() => {
    exitCineReplay();
    mutateState((s) => {
      if (s.fluoroMode === 'roadmap') {
        return { ...s, fluoroMode: 'fluoro' };
      }
      const hasLiveContrast = Object.values(s.contrast.nodeConcentration).some((v) => v > 0.12);
      const nextRoadmap: Record<string, number> = hasLiveContrast
        ? { ...s.contrast.nodeConcentration }
        : s.contrast.roadmapCaptured
          ? s.contrast.roadmapConcentrations
          : Object.fromEntries(
              cardiacCaseRef.current.graph.orderedNodeIds.map((id) => [id, 0.85])
            );
      return {
        ...s,
        fluoroMode: 'roadmap',
        contrast: {
          ...s.contrast,
          roadmapConcentrations: nextRoadmap,
          roadmapCaptured: true,
        },
      };
    }, false);
  }, [exitCineReplay, mutateState]);

  const handleToggleBreathHold = useCallback(() => {
    mutateState(
      (s) => ({
        ...s,
        kinematics: {
          ...s.kinematics,
          breathHoldActive: !s.kinematics.breathHoldActive,
        },
      }),
      false
    );
  }, [mutateState]);

  const handleToggleAutopilot = useCallback(() => {
    exitCineReplay();
    mutateState((s) => {
      const nextActive = !s.autopilotActive;
      return {
        ...s,
        autopilotActive: nextActive,
        autopilotPhase: nextActive ? 'Starting Autonomous PCI Demo…' : 'Manual Control',
      };
    }, false);
  }, [exitCineReplay, mutateState]);

  const handleSelectAuxPanel = useCallback(
    (mode: AuxPanelMode) => {
      mutateState((s) => ({
        ...s,
        auxPanelMode: mode,
        metrics: {
          ...s.metrics,
          intravascularImagingUsed:
            s.metrics.intravascularImagingUsed || mode === 'ivus' || mode === 'oct',
          stentBoostUsed: s.metrics.stentBoostUsed || mode === 'stentboost',
        },
      }));
    },
    [mutateState]
  );

  const handleTriggerOctFlush = useCallback(() => {
    mutateState((s) => ({
      ...s,
      contrast: {
        ...s.contrast,
        octFlushActiveSec: 4.5,
      },
      metrics: {
        ...s.metrics,
        contrastUsedMl: s.metrics.contrastUsedMl + 8,
        intravascularImagingUsed: true,
      },
    }));
  }, [mutateState]);

  const handleCaptureCineFrame = useCallback((dataUrl: string) => {
    setCineFrames((prev) => {
      const next =
        prev.length >= 45 ? [...prev.slice(prev.length - 44), dataUrl] : [...prev, dataUrl];
      if (next.length === 8) {
        const s = simStateRef.current;
        const kind = s.lesion.stented || s.metrics.deferredPciAppropriately ? 'final' : 'baseline';
        onCaptureKeyframeRef.current?.(kind, dataUrl);
      }
      return next;
    });
  }, []);

  const handleToggleCineReplay = useCallback(() => {
    if (cineReplayIdxRef.current !== null) {
      setCinePlaying(false);
      setCineReplayIdx(null);
      return;
    }
    if (cineFrames.length === 0) return;
    setMoreOpen(false);
    setCineReplayIdx(Math.min(cineFrames.length - 1, Math.floor(cineFrames.length * 0.45)));
    setCinePlaying(true);
  }, [cineFrames.length]);

  const handleTriggerDrill = useCallback(
    (kind: CardiacDrillKind) => {
      exitCineReplay();
      mutateState((s) => triggerCardiacComplicationDrill(s, kind), true);
    },
    [exitCineReplay, mutateState]
  );

  const handleResetAll = useCallback(() => {
    setCineFrames([]);
    setCineReplayIdx(null);
    setCinePlaying(false);
    seenWarningIdsRef.current.clear();
    dismissAlert();
    onResetCase();
  }, [dismissAlert, onResetCase]);

  const handleUpdateCArm = useCallback(
    (next: CardiacCArmAngles) => {
      mutateState((s) => ({ ...s, cArm: next }));
    },
    [mutateState]
  );

  /* ---------------------------------------------------------------------- */
  /* Coach Action Executor (all 17 CardiacCoachActionId values!)             */
  /* ---------------------------------------------------------------------- */

  const handleCoachAction = useCallback(
    (id: CardiacCoachActionId) => {
      if (id.startsWith('select:')) {
        const dev = id.slice('select:'.length) as PciDeviceId;
        handleSelectDevice(dev);
        return;
      }
      switch (id) {
        case 'run_cine':
          handleTriggerCine();
          break;
        case 'toggle_roadmap':
          handleToggleRoadmap();
          break;
        case 'measure_ifr':
          handleEqualizeWire();
          break;
        case 'give_adenosine':
          handleAdministerDrug('adenosine');
          break;
        case 'give_nitro':
          handleAdministerDrug('ntg');
          break;
        case 'defer_omt':
          handleDeferPciOmt();
          break;
        case 'pull_guide_back': {
          // Retract the 6F guide cleanly back to coaxial seating (~1.5 mm ostial depth) in one click
          exitCineReplay();
          mutateState((prev) => {
            let next = setActivePciDevice(prev, 'guide');
            const targetPullMm = Math.max(7.0, next.coaxial.guideSeating.ostialDepthMm - 1.5);
            const stepCount = Math.max(3, Math.ceil(targetPullMm / 2.2));
            const dt = 0.1;
            const speed = -(targetPullMm / (stepCount * dt));
            const clampedSpeed = Math.max(-24, Math.min(-12, speed));
            for (let i = 0; i < stepCount; i++) {
              next = stepCardiacSimulation(
                next,
                cardiacCaseRef.current,
                {
                  advanceSpeedMmPerSec: clampedSpeed,
                  torqueDeltaDeg: 0,
                  fluoroPedalDown: true,
                  injectingContrast: false,
                  cineRequested: false,
                  targetPressureAtm: null,
                },
                dt
              );
              if (
                next.coaxial.guideSeating.ostialDepthMm <= 2.2 &&
                next.hemo.pressureStatus === 'normal'
              ) {
                break;
              }
            }
            return next;
          }, true);
          break;
        }
        case 'inflate_nominal': {
          const cur = simStateRef.current.coaxial;
          const activeDev = cur.devices[cur.activeDevice];
          const nom = activeDev.nominalAtm ?? (cur.activeDevice === 'balloon' ? 10 : 12);
          handleSetIndeflatorAtm(nom);
          break;
        }
        case 'inflate_high_nc': {
          if (simStateRef.current.coaxial.activeDevice !== 'nc_balloon') {
            handleSelectDevice('nc_balloon');
          }
          handleSetIndeflatorAtm(18);
          break;
        }
        case 'inflate_tamponade': {
          const curId = simStateRef.current.coaxial.activeDevice;
          if (curId !== 'balloon' && curId !== 'nc_balloon') {
            handleSelectDevice('balloon');
          }
          handleSetIndeflatorAtm(5);
          break;
        }
        case 'deflate_balloon':
          handleSetIndeflatorAtm(0);
          break;
        case 'open_ivus':
          handleSelectAuxPanel('ivus');
          break;
        case 'open_oct':
          handleSelectAuxPanel('oct');
          break;
        case 'open_stentboost':
          handleSelectAuxPanel('stentboost');
          break;
        case 'open_results':
          onOpenDebrief();
          break;
        case 'stop_demo':
          mutateState((s) => ({
            ...s,
            autopilotActive: false,
            autopilotPhase: 'Manual Control',
          }));
          break;
      }
    },
    [
      exitCineReplay,
      handleAdministerDrug,
      handleDeferPciOmt,
      handleEqualizeWire,
      handleSelectAuxPanel,
      handleSelectDevice,
      handleSetIndeflatorAtm,
      handleToggleRoadmap,
      handleTriggerCine,
      mutateState,
      onOpenDebrief,
    ]
  );

  /* ---------------------------------------------------------------------- */
  /* Global Cath Lab Keyboard Shortcuts                                      */
  /* ---------------------------------------------------------------------- */

  useEffect(() => {
    const isTyping = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const key = e.key.toLowerCase();

      if (
        e.code === 'Space' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        e.preventDefault();
      }

      if (
        cineReplayIdxRef.current !== null &&
        (e.code === 'Space' || key === 'w' || key === 's' || key === 'x' || e.key === 'Escape')
      ) {
        exitCineReplay();
        if (e.key === 'Escape') return;
      }

      if (
        key === 'w' ||
        key === 's' ||
        key === 'a' ||
        key === 'd' ||
        key === 'c' ||
        e.code === 'Space' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'Shift'
      ) {
        keysRef.current.add(e.code === 'Space' ? 'Space' : key);
        if (simStateRef.current.autopilotActive && key !== 'shift' && e.code !== 'Space') {
          mutateState((s) => ({ ...s, autopilotActive: false, autopilotPhase: 'Manual Takeover' }));
        }
      }

      if (e.repeat) return;

      if (KEY_TO_DEVICE[e.key]) {
        handleSelectDevice(KEY_TO_DEVICE[e.key]);
        return;
      }

      if (key === 'x') {
        handleTriggerCine();
      } else if (key === 'r') {
        handleToggleRoadmap();
      } else if (key === '[') {
        handleStepIndeflatorAtm(-2);
      } else if (key === ']') {
        handleStepIndeflatorAtm(2);
      } else if (e.key === '0') {
        const curDev = simStateRef.current.coaxial.activeDevice;
        if (
          curDev === 'balloon' ||
          curDev === 'stent' ||
          curDev === 'nc_balloon' ||
          simStateRef.current.coaxial.indeflator.pressureAtm > 0.2
        ) {
          handleSetIndeflatorAtm(0);
        }
      } else if (key === 'e') {
        handleEqualizeWire();
      } else if (key === 'f') {
        handleAdministerDrug('adenosine');
      } else if (key === 'n') {
        handleAdministerDrug('ntg');
      } else if (key === 'h' || key === 'b') {
        handleToggleBreathHold();
      } else if (key === 'p' && !simStateRef.current.examMode) {
        handleToggleAutopilot();
      } else if (key === 'm') {
        setMoreOpen((v) => !v);
      } else if (e.key === '?') {
        e.preventDefault();
        onOpenHelp();
      } else if (e.key === 'Escape') {
        setMoreOpen(false);
        exitCineReplay();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      keysRef.current.delete(e.code === 'Space' ? 'Space' : key);
    };

    const onBlur = () => {
      keysRef.current.clear();
      deckAdvanceSpeedRef.current = 0;
      deckTorqueSpeedRef.current = 0;
      deckInjectingRef.current = false;
      deckPedalRef.current = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    exitCineReplay,
    handleAdministerDrug,
    handleEqualizeWire,
    handleSelectDevice,
    handleSetIndeflatorAtm,
    handleStepIndeflatorAtm,
    handleToggleAutopilot,
    handleToggleBreathHold,
    handleToggleRoadmap,
    handleTriggerCine,
    mutateState,
    onOpenHelp,
  ]);

  /* ---------------------------------------------------------------------- */
  /* Real-Time 60 fps requestAnimationFrame Cardiac Cath-Lab Physics Loop   */
  /* ---------------------------------------------------------------------- */

  useEffect(() => {
    let rafId = 0;
    let lastMs = performance.now();
    let lastReactPushMs = 0;
    const MAX_FRAME_SEC = 0.2;
    const MAX_SUBSTEP_SEC = 0.04;

    const tick = (nowMs: number) => {
      const elapsedSec = Math.max(0.001, (nowMs - lastMs) / 1000);
      lastMs = nowMs;

      let current = simStateRef.current;
      const cCase = cardiacCaseRef.current;

      if (current.metrics.cineRunsCount === 0 && prevCineRunsRef.current > 0) {
        prevCineRunsRef.current = 0;
        setCineFrames([]);
        setCineReplayIdx(null);
        setCinePlaying(false);
      }

      if (current.running) {
        const clamped = Math.min(MAX_FRAME_SEC, elapsedSec);
        const substeps = Math.max(1, Math.ceil(clamped / MAX_SUBSTEP_SEC));
        const subDt = clamped / substeps;
        let forceImmediatePush = false;

        for (let i = 0; i < substeps; i++) {
          let inputs: CardiacInputs;

          if (current.autopilotActive) {
            const auto = stepCardiacAutopilot(current, cCase, subDt);
            if (auto.statePatch) {
              current = { ...current, ...auto.statePatch };
            }
            inputs = auto.inputs;
            if (inputs.cineRequested) {
              setCineFrames([]);
              forceImmediatePush = true;
            }
            current = {
              ...current,
              autopilotPhase: auto.phaseLabel,
              autopilotActive: auto.done ? false : current.autopilotActive,
            };
            if (auto.done) forceImmediatePush = true;
          } else {
            const keys = keysRef.current;
            const fine = keys.has('shift') ? 0.38 : 1.0;

            let advanceSpeed = deckAdvanceSpeedRef.current;
            if (keys.has('w') || keys.has('arrowup')) advanceSpeed += 20 * fine;
            if (keys.has('s') || keys.has('arrowdown')) advanceSpeed -= 20 * fine;

            let torqueSpeed = deckTorqueSpeedRef.current;
            if (keys.has('a') || keys.has('arrowleft')) torqueSpeed -= 155 * fine;
            if (keys.has('d') || keys.has('arrowright')) torqueSpeed += 155 * fine;

            let cineBurst = false;
            if (cineAutoInjectSecRef.current > 0) {
              cineAutoInjectSecRef.current = Math.max(0, cineAutoInjectSecRef.current - subDt);
              cineBurst = true;
            }

            const injectingContrast = keys.has('c') || deckInjectingRef.current || cineBurst;
            const activeMove =
              Math.abs(advanceSpeed) > 0.05 || Math.abs(torqueSpeed) > 0.1;
            const fluoroPedalDown =
              keys.has('Space') ||
              deckPedalRef.current ||
              injectingContrast ||
              (!precisionRef.current && activeMove);

            const cineRequested = pendingCineRef.current;
            if (cineRequested) {
              pendingCineRef.current = false;
              forceImmediatePush = true;
            }

            inputs = {
              advanceSpeedMmPerSec: advanceSpeed,
              torqueDeltaDeg: torqueSpeed * subDt,
              fluoroPedalDown,
              injectingContrast,
              cineRequested,
              targetPressureAtm: null,
            };
          }

          current = stepCardiacSimulation(current, cCase, inputs, subDt);
        }

        if (current.metrics.cineRunsCount > prevCineRunsRef.current) {
          prevCineRunsRef.current = current.metrics.cineRunsCount;
          setCineReplayIdx(null);
          setCinePlaying(false);
        }

        simStateRef.current = current;
        onTimelineSampleRef.current?.(current);

        if (forceImmediatePush || nowMs - lastReactPushMs >= 24) {
          lastReactPushMs = nowMs;
          onSimStateChangeRef.current(current);
        }
      }

      audioEngineRef.current?.update(simStateRef.current, nowMs);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  /* ---------------------------------------------------------------------- */
  /* Derived View State & Deterministic Cardiology Coach                     */
  /* ---------------------------------------------------------------------- */

  const inCineReplay = cineReplayIdx !== null && cineFrames.length > 0;
  const clampedReplayIdx = inCineReplay
    ? Math.max(0, Math.min(cineFrames.length - 1, cineReplayIdx))
    : 0;
  const canReplayCine = cineFrames.length >= 3 && !simState.autopilotActive;

  const coach = useMemo(
    () =>
      computeCardiacCoach({
        simState,
        cardiacCase,
        replayActive: inCineReplay,
        activeNotice: activeAlert,
      }),
    [simState, cardiacCase, inCineReplay, activeAlert]
  );

  const plainCopy = useMemo(() => getCardiacCasePlainCopy(cardiacCase), [cardiacCase]);
  const phaseLabels = cardiacCase.shouldDeferPci
    ? CARDIAC_DEFER_PHASE_LABELS
    : CARDIAC_PHASE_LABELS;

  const { metrics, contrast, fluoroPedalDown } = simState;
  const beamOn = fluoroPedalDown || contrast.cineActive;
  const contrastUsed = Math.round(metrics.contrastUsedMl);
  const contrastBudget = cardiacCase.patientProfile?.contrastBudgetMl ?? 180;
  const contrastRatio = contrastBudget > 0 ? contrastUsed / contrastBudget : 0;

  const modeChip = simState.autopilotActive
    ? { tone: 'accent' as const, label: 'Demo', title: 'Auto Demo is running. Press any control to take over.' }
    : isExam
      ? { tone: 'warn' as const, label: 'Exam', title: 'Blind Exam mode: hints & companion monitors hidden.' }
      : { tone: 'neutral' as const, label: 'Guided', title: 'Guided mode: step-by-step coach below the X-ray.' };

  const auxOptions = useMemo(
    () => [
      { value: 'heart3d' as AuxPanelMode, label: '3D Heart' },
      {
        value: 'ivus' as AuxPanelMode,
        label: (
          <span className={coach.highlight.includes('ivus') ? 'text-accent font-semibold' : undefined}>
            IVUS
          </span>
        ),
      },
      {
        value: 'oct' as AuxPanelMode,
        label: (
          <span className={coach.highlight.includes('oct') ? 'text-accent font-semibold' : undefined}>
            OCT
          </span>
        ),
      },
      {
        value: 'stentboost' as AuxPanelMode,
        label: (
          <span
            className={
              coach.highlight.includes('stentboost') ? 'text-accent font-semibold' : undefined
            }
          >
            StentBoost
          </span>
        ),
      },
    ],
    [coach.highlight]
  );

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-canvas select-none">
      {/* ------------------------------------------------------------------ */}
      {/* 1 · Calm 52 px Cath Lab Top Bar                                     */}
      {/* ------------------------------------------------------------------ */}
      <header
        className="flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-line/70 bg-canvas px-3 overflow-hidden"
        onMouseDown={(e) => e.preventDefault()}
      >
        {/* Left: Back to Cases · Wordmark · Plain Case Title · Mode Chip (truncates cleanly!) */}
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          <Button
            variant="ghost"
            className="shrink-0 !px-2"
            icon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
            onClick={onBackToCases}
            title="Return to Vasa Cases"
          >
            Cases
          </Button>
          <span className="inline-flex shrink-0 items-center gap-1.5 border-l border-line pl-2.5" title="Vasa — Quiet hands. Clear vessels.">
            <CoroMark size={20} />
            <span className="hidden text-[16px] font-light tracking-[0.02em] text-ink-1 2xl:inline">
              Vasa
            </span>
          </span>
          <span
            className="min-w-0 truncate text-14 font-medium text-ink-1"
            title={`${plainCopy.plainTitle} · ${cardiacCase.targetVesselLabel}`}
          >
            {plainCopy.plainTitle}
          </span>
          <span className="hidden shrink-0 whitespace-nowrap font-mono text-12 text-ink-3 sm:inline">
            {cardiacCase.patientAge}
            {cardiacCase.patientSex}
          </span>
          <Chip tone={modeChip.tone} title={modeChip.title} className="shrink-0">
            {modeChip.label}
          </Chip>
        </div>

        {/* Center: Clean Non-Overlapping Active-Label Stepper (hidden in Exam) */}
        {!isExam ? (
          <div className="flex shrink-0 items-center justify-center">
            <PhaseStepper labels={phaseLabels} coach={coach} />
          </div>
        ) : null}

        {/* Right: Calm Simplified Telemetry (Time · Dye, plus X-ray when detailedHud ON) + Utility Actions */}
        <div className="flex shrink-0 items-center gap-3">
          <div className="hidden shrink-0 items-center gap-3 text-12 md:flex">
            <span className="whitespace-nowrap text-ink-3" title="Elapsed procedure time">
              Time{' '}
              <span className="ml-0.5 font-mono font-medium text-ink-1">
                {formatClock(metrics.procedureElapsedSec)}
              </span>
            </span>
            {prefs.detailedHud ? (
              <span
                className={cx(
                  'whitespace-nowrap',
                  beamOn ? 'text-warn cv-alarm' : 'text-ink-3'
                )}
                title="Total fluoroscopy + cine X-ray time (also in More → Imaging & Dose)"
              >
                X-ray{' '}
                <span className={cx('ml-0.5 font-mono font-medium', beamOn ? 'text-warn' : 'text-ink-1')}>
                  {formatClock(metrics.fluoroTimeSec + metrics.cineTimeSec)}
                </span>
              </span>
            ) : null}
            <span
              className="whitespace-nowrap text-ink-3"
              title={`Iodinated contrast dye used · Kidney safety limit ${contrastBudget} mL (3× eGFR)`}
            >
              Dye{' '}
              <span
                className={cx(
                  'ml-0.5 font-mono font-medium',
                  contrastRatio > 1.0
                    ? 'text-danger cv-alarm'
                    : contrastRatio > 0.66
                      ? 'text-warn'
                      : 'text-ink-1'
                )}
              >
                {contrastUsed}/{contrastBudget} mL
              </span>
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <ThemeSwitcher compact className="mr-0.5" />
            <IconButton
              label={audioEnabled ? 'Sound is on. Click to mute.' : 'Sound is off. Click to turn on.'}
              aria-pressed={audioEnabled}
              onClick={onToggleAudio}
            >
              {audioEnabled ? (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              ) : (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              )}
            </IconButton>
            <Button
              variant="ghost"
              onClick={onOpenHelp}
              title="Controls, shortcuts & cardiology glossary (?)"
            >
              Help
            </Button>
            <Button
              variant={moreOpen ? 'on' : 'ghost'}
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
              title="Views, imaging, radiation, demo & settings (M)"
            >
              More
            </Button>
            <Button
              variant={coach.tone === 'success' ? 'primary' : 'secondary'}
              className="ml-0.5"
              onClick={onOpenDebrief}
              title="Finish case and view your results"
            >
              Finish
            </Button>
          </div>
        </div>
      </header>

      {/* ------------------------------------------------------------------ */}
      {/* 2 · Monitor Bay (+ Slide-Over More Drawer)                          */}
      {/* ------------------------------------------------------------------ */}
      <div className="relative flex min-h-0 flex-1 gap-2 px-2 pt-2 overflow-hidden">
        {/* Left Primary Column: Real-CT Fluoroscopy + Sleek Mac-Lab Hemodynamics */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden">
          <div className="cv-well relative min-h-0 flex-1">
            <CardiacFluoroViewport
              cardiacCase={cardiacCase}
              simState={simState}
              detailedHud={prefs.detailedHud}
              onChangeCArm={handleUpdateCArm}
              onCaptureCineFrame={handleCaptureCineFrame}
              replayFrameUrl={inCineReplay ? cineFrames[clampedReplayIdx] : null}
              replayLabel={
                inCineReplay
                  ? `CINE REPLAY · F${clampedReplayIdx + 1}/${cineFrames.length} · 15 fps`
                  : undefined
              }
              onExitReplay={exitCineReplay}
              calloutPins={cardiacCase.calloutPins}
              lesionAnnotation={cardiacCase.lesionAnnotation}
              className="h-full w-full"
            />
          </div>

          <MacLabMonitor hemo={simState.hemo} complications={simState.complications} />
        </div>

        {/* Right Companion Monitor (theme-native header + crisp dark diagnostic well — hidden in Exam) */}
        {!isExam ? (
          <aside className="cv-card flex w-[368px] shrink-0 flex-col overflow-hidden xl:w-[408px]">
            <div className="shrink-0 border-b border-line bg-surface-1 p-1.5">
              <Segmented
                value={simState.auxPanelMode}
                options={auxOptions}
                onChange={handleSelectAuxPanel}
                size="sm"
                fullWidth
                ariaLabel="Companion imaging view"
              />
            </div>

            <div className="cv-well relative min-h-0 flex-1 overflow-hidden !rounded-none !border-0">
              {simState.auxPanelMode === 'heart3d' ? (
                <BeatingHeart3D
                  cardiacCase={cardiacCase}
                  simState={simState}
                  compact
                  calloutPins={cardiacCase.calloutPins}
                  lesionAnnotation={cardiacCase.lesionAnnotation}
                  anatomyMeshUrl={cardiacCase.ctAnatomyMeshUrl}
                  inlineAnatomyMeshes={cardiacCase.inlineAnatomyMeshes}
                  showScctLabels={!isExam && prefs.showScctLabels}
                  showCalloutPins={!isExam && prefs.showCalloutPins}
                  showMyocardium={prefs.showMyocardium}
                  showFlow={prefs.showFlow}
                  examMode={isExam}
                  className="h-full w-full"
                />
              ) : null}

              {simState.auxPanelMode === 'ivus' || simState.auxPanelMode === 'oct' ? (
                <IvusOctViewer
                  mode={simState.auxPanelMode}
                  cardiacCase={cardiacCase}
                  simState={simState}
                  pullbackFrac={simState.imagingPullbackFrac}
                  onChangePullbackFrac={(next) =>
                    mutateState((s) => ({ ...s, imagingPullbackFrac: next }))
                  }
                  onTriggerOctFlush={handleTriggerOctFlush}
                  className="h-full w-full"
                />
              ) : null}

              {simState.auxPanelMode === 'stentboost' ? (
                <StentBoostViewer
                  cardiacCase={cardiacCase}
                  simState={simState}
                  onCaptureSnapshot={(url) => onCaptureKeyframe?.('stentboost', url)}
                  className="h-full w-full"
                />
              ) : null}
            </div>
          </aside>
        ) : null}

        {/* Level-2 More Drawer (380 px right-hand slide-over) */}
        {moreOpen ? (
          <div className="absolute bottom-2 right-2 top-2 z-30 w-[380px] max-w-[94vw]">
            <CathMorePanel
              cardiacCase={cardiacCase}
              simState={simState}
              tab={moreTab}
              onChangeTab={setMoreTab}
              prefs={prefs}
              onUpdatePrefs={updatePrefs}
              onUpdateCArm={handleUpdateCArm}
              onToggleBreathHold={handleToggleBreathHold}
              onSelectAuxPanel={handleSelectAuxPanel}
              onTriggerOctFlush={handleTriggerOctFlush}
              canReplay={canReplayCine}
              cineFrameCount={cineFrames.length}
              onReplay={handleToggleCineReplay}
              onToggleAutopilot={handleToggleAutopilot}
              onToggleExamMode={onToggleExamMode}
              onTriggerDrill={handleTriggerDrill}
              onResetCase={handleResetAll}
              audioEnabled={audioEnabled}
              onToggleAudio={onToggleAudio}
              onOpenHelp={onOpenHelp}
              onClose={() => setMoreOpen(false)}
            />
          </div>
        ) : null}
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* 3 · Optional 15 fps Cine Replay Bar (only visible during replay)    */}
      {/* ------------------------------------------------------------------ */}
      {inCineReplay ? (
        <section
          aria-label="Cine replay"
          className="cv-card cv-rise mx-2 mt-2 flex h-10 shrink-0 items-center gap-3 px-2.5"
          onMouseDown={(e) => {
            if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
          }}
        >
          <div className="flex shrink-0 items-center gap-1">
            <IconButton
              size="sm"
              variant={cinePlaying ? 'on' : 'secondary'}
              label={cinePlaying ? 'Pause replay' : 'Play 15 fps cine loop'}
              onClick={() => setCinePlaying((p) => !p)}
            >
              {cinePlaying ? (
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </IconButton>
            <IconButton
              size="sm"
              label="Previous frame"
              onClick={() => {
                setCinePlaying(false);
                setCineReplayIdx((i) =>
                  i === null ? 0 : (i - 1 + cineFrames.length) % cineFrames.length
                );
              }}
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <IconButton
              size="sm"
              label="Next frame"
              onClick={() => {
                setCinePlaying(false);
                setCineReplayIdx((i) => (i === null ? 0 : (i + 1) % cineFrames.length));
              }}
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
          </div>

          <span className="shrink-0 font-mono text-12 tabular-nums text-ink-2">
            Frame <span className="font-medium text-ink-1">{clampedReplayIdx + 1}</span> of{' '}
            {cineFrames.length} · 15 fps
          </span>

          <input
            type="range"
            min={0}
            max={Math.max(0, cineFrames.length - 1)}
            step={1}
            value={clampedReplayIdx}
            onChange={(e) => {
              setCinePlaying(false);
              setCineReplayIdx(Number(e.target.value));
            }}
            onPointerUp={(e) => e.currentTarget.blur()}
            aria-label="15 fps cine frame scrubber"
            className="cv-slider min-w-[120px] flex-1"
          />

          <Button size="sm" variant="primary" shortcut="Esc" onClick={exitCineReplay}>
            Back to live
          </Button>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {/* 4 · CardiacCoachBar (Single Plain-English Guidance Surface)         */}
      {/* ------------------------------------------------------------------ */}
      <CardiacCoachBar
        className="mx-2 mt-2"
        coach={coach}
        onAction={handleCoachAction}
        onDismiss={dismissAlert}
      />

      {/* ------------------------------------------------------------------ */}
      {/* 5 · Calm 3-Group Cardiology Control Dock                            */}
      {/* ------------------------------------------------------------------ */}
      <div className="h-[152px] shrink-0 p-2">
        <CathLabDeck
          cardiacCase={cardiacCase}
          simState={simState}
          highlight={coach.highlight}
          precision={prefs.precisionControls}
          canReplay={canReplayCine}
          onReplay={handleToggleCineReplay}
          replayActive={inCineReplay}
          onSelectDevice={handleSelectDevice}
          onSetAdvanceSpeed={(speed) => {
            if (Math.abs(speed) > 0) {
              exitCineReplay();
              if (simStateRef.current.autopilotActive) {
                mutateState((s) => ({
                  ...s,
                  autopilotActive: false,
                  autopilotPhase: 'Manual Takeover',
                }));
              }
            }
            deckAdvanceSpeedRef.current = speed;
          }}
          onStepAdvanceMm={handleStepAdvanceMm}
          onSetTorqueSpeed={(degPerSec) => {
            if (Math.abs(degPerSec) > 0 && simStateRef.current.autopilotActive) {
              mutateState((s) => ({
                ...s,
                autopilotActive: false,
                autopilotPhase: 'Manual Takeover',
              }));
            }
            deckTorqueSpeedRef.current = degPerSec;
          }}
          onRotateTorqueDelta={handleRotateTorqueDelta}
          onPedalChange={(down) => {
            if (down) exitCineReplay();
            deckPedalRef.current = down;
          }}
          onSetInjecting={(injecting) => {
            if (injecting) exitCineReplay();
            deckInjectingRef.current = injecting;
          }}
          onTriggerCine={handleTriggerCine}
          onToggleRoadmap={handleToggleRoadmap}
          onSetIndeflatorAtm={handleSetIndeflatorAtm}
          onStepIndeflatorAtm={handleStepIndeflatorAtm}
          onEqualizeWire={handleEqualizeWire}
          onAdministerDrug={handleAdministerDrug}
          onDeferPciOmt={handleDeferPciOmt}
        />
      </div>
    </div>
  );
};
