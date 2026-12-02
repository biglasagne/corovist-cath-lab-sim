import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Film,
  Info,
  Keyboard,
  ListChecks,
  MapPin,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Tag,
  Wind,
  X,
} from 'lucide-react';
import type {
  AuxPanelMode,
  CardiacCase,
  CardiacInputs,
  CardiacSimulationState,
  CardiacWarning,
  PciDeviceId,
} from '../types/coronary';
import { CARDIAC_WORKING_VIEWS } from '../data/cardiacCases';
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
import { CardiacFluoroViewport } from './CardiacFluoroViewport';
import { MacLabMonitor } from './MacLabMonitor';
import { CathLabDeck } from './CathLabDeck';
import { BeatingHeart3D } from './BeatingHeart3D';
import { IvusOctViewer } from './IvusOctViewer';
import { StentBoostViewer } from './StentBoostViewer';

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

const FOV_OPTIONS = [25, 20, 16, 12];

function formatLaoRao(deg: number): string {
  const r = Math.round(deg);
  if (r === 0) return 'AP 0°';
  return r > 0 ? `LAO ${r}°` : `RAO ${Math.abs(r)}°`;
}

function formatCranCaud(deg: number): string {
  const r = Math.round(deg);
  if (r === 0) return '0°';
  return r > 0 ? `CRAN ${r}°` : `CAUD ${Math.abs(r)}°`;
}

export const CathLabSuite: React.FC<CathLabSuiteProps> = ({
  cardiacCase,
  simState,
  onSimStateChange,
  onResetCase,
  onOpenDebrief,
  onOpenHelp,
  audioEngine,
  onToggleExamMode,
  onTimelineSample,
  onCaptureKeyframe,
}) => {
  const [proctorOpen, setProctorOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [cArmOpen, setCArmOpen] = useState(false);
  const [showScctLabels, setShowScctLabels] = useState(true);
  const [showCalloutPins, setShowCalloutPins] = useState(true);
  const [confirmReset, setConfirmReset] = useState(false);
  const confirmTimerRef = useRef<number | null>(null);

  // 15 fps Cine Ring-Buffer Replay state (progressively disclosed once >= 3 frames captured)
  const [cineFrames, setCineFrames] = useState<string[]>([]);
  const [cineReplayIdx, setCineReplayIdx] = useState<number | null>(null);
  const [cinePlaying, setCinePlaying] = useState(false);
  const cineReplayIdxRef = useRef<number | null>(null);
  cineReplayIdxRef.current = cineReplayIdx;

  // Live transient warning / milestone alert (auto-dismissed after 5.5s)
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

  // Refs for jitter-free 60fps simulation loop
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

  useEffect(() => {
    if (isExam) setProctorOpen(false);
  }, [isExam]);

  const exitCineReplay = useCallback(() => {
    if (cineReplayIdxRef.current !== null) {
      setCinePlaying(false);
      setCineReplayIdx(null);
    }
  }, []);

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
    setConfirmReset(false);
    seenWarningIdsRef.current.clear();
    dismissAlert();
  }, [cardiacCase.id, dismissAlert]);

  useEffect(() => {
    return () => {
      if (alertTimerRef.current !== null) window.clearTimeout(alertTimerRef.current);
      if (confirmTimerRef.current !== null) window.clearTimeout(confirmTimerRef.current);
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

    const rank = (s: CardiacWarning['severity']) => (s === 'critical' ? 3 : s === 'warning' ? 2 : 1);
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

  const mutateState = useCallback(
    (updater: (prev: CardiacSimulationState) => CardiacSimulationState, disableAutopilot = false) => {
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

  // Discrete clinical handlers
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
        const nextAtm = Math.max(0, Math.min(22, Math.round(s.coaxial.indeflator.targetAtm + deltaAtm)));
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
      // Capture live arterial concentration into DCR roadmap if present, else reuse existing or default target tree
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
      const next = prev.length >= 45 ? [...prev.slice(prev.length - 44), dataUrl] : [...prev, dataUrl];
      // Capture representative peak-opacification baseline/final keyframes around frame 8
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
    setCArmOpen(false);
    setCineReplayIdx(Math.min(cineFrames.length - 1, Math.floor(cineFrames.length * 0.45)));
    setCinePlaying(true);
  }, [cineFrames.length]);

  const handleTriggerDrill = useCallback(
    (kind: 'damping' | 'vasospasm' | 'no_reflow' | 'perforation') => {
      setCArmOpen(false);
      exitCineReplay();
      mutateState((s) => triggerCardiacComplicationDrill(s, kind), true);
    },
    [exitCineReplay, mutateState]
  );

  const handleResetCaseClick = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      if (confirmTimerRef.current !== null) window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = window.setTimeout(() => {
        setConfirmReset(false);
        confirmTimerRef.current = null;
      }, 3000);
      return;
    }
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setConfirmReset(false);
    setCArmOpen(false);
    setCineFrames([]);
    setCineReplayIdx(null);
    setCinePlaying(false);
    seenWarningIdsRef.current.clear();
    dismissAlert();
    onResetCase();
  };

  const handleFlowStageClick = (idx: number) => {
    exitCineReplay();
    if (idx === 0 || idx === 4) {
      handleTriggerCine();
    } else if (idx === 1) {
      handleSelectDevice('wire');
    } else if (idx === 2) {
      handleSelectDevice(simState.lesion.preDilated ? 'stent' : 'balloon');
    } else if (idx === 3) {
      if (simState.lesion.stented) {
        handleSelectDevice('nc_balloon');
        if (!isExam) handleSelectAuxPanel('stentboost');
      } else {
        handleSelectDevice('stent');
      }
    }
  };

  // Global Cath Lab Keyboard Shortcuts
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
        if (curDev === 'balloon' || curDev === 'stent' || curDev === 'nc_balloon') {
          handleSetIndeflatorAtm(0);
        }
      } else if (key === 'e') {
        handleEqualizeWire();
      } else if (key === 'f') {
        handleAdministerDrug('adenosine');
      } else if (key === 'n') {
        handleAdministerDrug('ntg');
      } else if (key === 'h') {
        handleToggleBreathHold();
      } else if (key === 'p' && !simStateRef.current.examMode) {
        handleToggleAutopilot();
      } else if (e.key === '?') {
        e.preventDefault();
        setControlsOpen((v) => {
          const next = !v;
          if (next) setProctorOpen(false);
          return next;
        });
      } else if (e.key === 'Escape') {
        setCArmOpen(false);
        setControlsOpen(false);
        setProctorOpen(false);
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
  ]);

  // Real-time 60 fps requestAnimationFrame cardiac cath-lab loop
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

      // External reset detection (e.g. Retry from Debrief)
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
              Math.abs(advanceSpeed) > 0.05 || Math.abs(torqueSpeed) > 0.1 || injectingContrast;
            const fluoroPedalDown = keys.has('Space') || deckPedalRef.current || activeMove;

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

        // Smooth 30–60 Hz UI sync (Mac-Lab canvas reads 60 fps continuously)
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

  // Derive 5-step clinical progress strip from proctor steps & state
  const proctorSteps = simState.metrics.proctorSteps;
  const completedSteps = proctorSteps.filter((s) => s.completed).length;
  const totalSteps = proctorSteps.length;
  const allStepsComplete = totalSteps > 0 && completedSteps === totalSteps;
  const activeProctorIdx = useMemo(() => {
    const idx = proctorSteps.findIndex((s) => s.active && !s.completed);
    return idx >= 0 ? idx : proctorSteps.findIndex((s) => !s.completed);
  }, [proctorSteps]);
  const activeProctorStep = activeProctorIdx >= 0 ? proctorSteps[activeProctorIdx] : null;

  const flowStages = [
    { label: 'Engage & Cine', done: simState.metrics.cineRunsCount >= 1 },
    {
      label: 'Wire & Phys.',
      done: simState.hemo.pressureWireDistal || simState.metrics.physiologyAssessed,
    },
    {
      label: cardiacCase.shouldDeferPci ? 'OMT Decision' : 'Pre-Dil & Stent',
      done: cardiacCase.shouldDeferPci
        ? simState.metrics.deferredPciAppropriately
        : simState.lesion.stented,
    },
    {
      label: 'Optimize',
      done: cardiacCase.shouldDeferPci
        ? simState.metrics.deferredPciAppropriately
        : simState.lesion.stented &&
          (simState.lesion.stentExpansionPct >= 88 || simState.lesion.postDilated),
    },
    { label: 'Final Cine', done: simState.metrics.finalCinePerformed },
  ];
  const firstIncompleteStage = flowStages.findIndex((s) => !s.done);
  const activeFlowIdx = firstIncompleteStage < 0 ? flowStages.length - 1 : firstIncompleteStage;

  // Contextual 1-click bedside CTA for calm guidance strip
  const guidanceCta = useMemo(() => {
    if (allStepsComplete) {
      return { label: 'View Case Debrief', onClick: onOpenDebrief, ok: true };
    }
    if (simState.metrics.cineRunsCount === 0) {
      return { label: 'Run Baseline Cine (X)', onClick: handleTriggerCine, ok: false };
    }
    if (
      cardiacCase.shouldDeferPci &&
      simState.hemo.pressureWireDistal &&
      !simState.metrics.deferredPciAppropriately &&
      simState.hemo.ffrValue > 0.8
    ) {
      return { label: 'Defer PCI (OMT)', onClick: handleDeferPciOmt, ok: true };
    }
    if (
      (simState.lesion.stented || simState.metrics.deferredPciAppropriately) &&
      !simState.metrics.finalCinePerformed
    ) {
      return { label: 'Run Final Cine (X)', onClick: handleTriggerCine, ok: false };
    }
    return null;
  }, [
    allStepsComplete,
    simState.metrics.cineRunsCount,
    simState.metrics.deferredPciAppropriately,
    simState.metrics.finalCinePerformed,
    simState.hemo.pressureWireDistal,
    simState.hemo.ffrValue,
    simState.lesion.stented,
    cardiacCase.shouldDeferPci,
    handleDeferPciOmt,
    handleTriggerCine,
    onOpenDebrief,
  ]);

  const inCineReplay = cineReplayIdx !== null && cineFrames.length > 0;
  const clampedReplayIdx = inCineReplay
    ? Math.max(0, Math.min(cineFrames.length - 1, cineReplayIdx))
    : 0;
  const canReplayCine = cineFrames.length >= 3 && !simState.autopilotActive;

  const { hemo, complications, cArm, skinDose } = simState;
  const psdMgy = Math.round(skinDose.peakSkinDoseMgy);

  const stripBtn = (active: boolean) =>
    `hosp-btn h-6 px-2 text-[11px] shrink-0 ${active ? 'hosp-btn-active' : ''}`;

  return (
    <div className="relative flex-1 min-h-0 flex flex-col bg-[#080c12] overflow-hidden select-none">
      {/* 34px Top Procedural Toolbar */}
      <div className="h-[34px] shrink-0 px-2.5 bg-[#0d121a] border-b border-[#243041] flex items-center justify-between gap-2">
        {isExam ? (
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 px-2 h-5 rounded-full bg-[#261d0c] border border-[#d99b26]/70 text-[#f5ce7a] text-[10.5px] font-mono font-semibold uppercase tracking-wider shrink-0">
              <EyeOff className="w-3 h-3" />
              Blind Exam
            </span>
            <span className="text-[11.5px] text-slate-300 truncate">
              Single-plane fluoroscopy + Mac-Lab strip · 3D Heart, IVUS/OCT, StentBoost &amp; Proctor hidden
            </span>
          </div>
        ) : (
          <div className="flex items-center min-w-0">
            {flowStages.map((st, idx) => {
              const active = idx === activeFlowIdx && !allStepsComplete;
              return (
                <React.Fragment key={st.label}>
                  <button
                    type="button"
                    onClick={() => handleFlowStageClick(idx)}
                    title={`Step ${idx + 1}: ${st.label}`}
                    className={`h-6 px-2 rounded-full border text-[11px] font-semibold whitespace-nowrap flex items-center gap-1 transition-colors shrink-0 ${
                      active
                        ? 'bg-[#163352] border-[#468ad4] text-slate-50'
                        : st.done
                          ? 'bg-[#10281f] border-[#2d936c]/65 text-[#8ee5be]'
                          : 'bg-[#121823] border-[#253042] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {st.done ? (
                      <Check className="w-2.5 h-2.5" />
                    ) : (
                      <span className="font-mono text-[10px] opacity-75">{idx + 1}</span>
                    )}
                    <span>{st.label}</span>
                  </button>
                  {idx < flowStages.length - 1 && (
                    <span
                      aria-hidden="true"
                      className={`w-2 h-px shrink-0 ${st.done ? 'bg-[#2d936c]/75' : 'bg-[#243041]'}`}
                    />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        )}

        <div className="flex items-center gap-1.5 shrink-0">
          {canReplayCine && (
            <button
              type="button"
              onClick={handleToggleCineReplay}
              title="Review saved 15 fps cardiac cine loop frame by frame"
              className={stripBtn(inCineReplay)}
            >
              <Film className="w-3 h-3 text-[#8cc0ea]" />
              <span>
                Replay Cine <span className="font-mono opacity-80">({cineFrames.length})</span>
              </span>
            </button>
          )}

          {!isExam && (
            <button
              type="button"
              onClick={handleToggleAutopilot}
              title={simState.autopilotActive ? simState.autopilotPhase : 'Watch full ACC/SCAI PCI procedure (P)'}
              className={stripBtn(simState.autopilotActive)}
            >
              {simState.autopilotActive ? (
                <>
                  <Pause className="w-3 h-3" />
                  <span>Stop Demo</span>
                </>
              ) : (
                <>
                  <Bot className="w-3 h-3 text-slate-400" />
                  <span>Auto Demo</span>
                  <span className="hidden xl:inline font-mono text-[9.5px] opacity-60">P</span>
                </>
              )}
            </button>
          )}

          {!isExam && (
            <button
              type="button"
              onClick={() =>
                setProctorOpen((v) => {
                  const next = !v;
                  if (next) setControlsOpen(false);
                  return next;
                })
              }
              className={stripBtn(proctorOpen)}
            >
              <ListChecks className="w-3 h-3" />
              <span>
                Proctor <span className="font-mono tabular-nums">{completedSteps}/{totalSteps}</span>
              </span>
            </button>
          )}

          {onToggleExamMode && !simState.autopilotActive && (
            <button
              type="button"
              onClick={onToggleExamMode}
              title={isExam ? 'Exit Blind Exam Mode' : 'Enter Fellowship Blind Exam Mode'}
              className={`hosp-btn h-6 px-2 text-[11px] shrink-0 ${
                isExam ? 'border-[#d99b26]/70 bg-[#261d0c] text-[#f5ce7a]' : ''
              }`}
            >
              <EyeOff className="w-3 h-3" />
              <span>{isExam ? 'Exit Exam' : 'Exam'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              setControlsOpen((v) => {
                const next = !v;
                if (next) setProctorOpen(false);
                return next;
              })
            }
            title="Quick Controls (?)"
            className={stripBtn(controlsOpen)}
          >
            <Keyboard className="w-3 h-3" />
            <kbd className="font-mono text-[10px]">?</kbd>
          </button>
        </div>
      </div>

      {/* 28px Priority-Ordered Clinical Guidance & Crisis Strip (hidden in Blind Exam Mode) */}
      {!isExam &&
        (hemo.pressureStatus === 'ventricularized' ? (
          <div
            role="alert"
            className="h-7 shrink-0 px-2.5 border-b bg-[#2b1115] border-[#ef4444]/70 text-[#fecaca] flex items-center justify-between gap-2 text-[11.5px]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <ShieldAlert className="w-3.5 h-3.5 text-[#ef4444] shrink-0 animate-alert-blink" />
              <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#ef4444]/25 shrink-0">
                Ventricularized
              </span>
              <span className="truncate font-semibold">
                VENTRICULARIZED Ao ({Math.round(hemo.systolicAo)}/{Math.round(hemo.diastolicAo)}) — Do NOT inject! Pull 6F Guide back 2–3 mm (S)
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                handleSelectDevice('guide');
                handleStepAdvanceMm(-4);
              }}
              className="h-5 px-2.5 rounded bg-[#7f1d1d] hover:bg-[#991b1b] border border-[#ef4444] text-white text-[10.5px] font-semibold shrink-0"
            >
              Pull Guide Back
            </button>
          </div>
        ) : complications.perforation.active && !complications.perforation.sealed ? (
          <div
            role="alert"
            className="h-7 shrink-0 px-2.5 border-b bg-[#2b1115] border-[#ef4444]/70 text-[#fecaca] flex items-center justify-between gap-2 text-[11.5px]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <ShieldAlert className="w-3.5 h-3.5 text-[#ef4444] shrink-0 animate-alert-blink" />
              <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#ef4444]/25 shrink-0">
                Perforation
              </span>
              <span className="truncate font-semibold">
                ELLIS III CORONARY PERFORATION — Inflate Balloon 5 ATM for prolonged tamponade (
                {Math.round(complications.perforation.tamponadeProgress * 100)}%)
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                handleSelectDevice('balloon');
                handleSetIndeflatorAtm(5);
              }}
              className="h-5 px-2.5 rounded bg-[#7f1d1d] hover:bg-[#991b1b] border border-[#ef4444] text-white text-[10.5px] font-semibold shrink-0"
            >
              Inflate Balloon 5 ATM
            </button>
          </div>
        ) : hemo.pressureStatus === 'damped' ? (
          <div
            role="status"
            className="h-7 shrink-0 px-2.5 border-b bg-[#261d0c] border-[#d99b26]/65 text-[#fde68a] flex items-center justify-between gap-2 text-[11.5px]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 text-[#d99b26] shrink-0" />
              <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#d99b26]/20 shrink-0">
                Damped Ao
              </span>
              <span className="truncate font-medium">
                OSTIAL PRESSURE DAMPING — Pull 6F Guide slightly back before injecting contrast
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                handleSelectDevice('guide');
                handleStepAdvanceMm(-3);
              }}
              className="h-5 px-2.5 rounded bg-[#3b2c10] hover:bg-[#4d3915] border border-[#d99b26]/75 text-[#fde68a] text-[10.5px] font-semibold shrink-0"
            >
              Pull Guide Back
            </button>
          </div>
        ) : complications.noReflow.active ? (
          <div
            role="status"
            className="h-7 shrink-0 px-2.5 border-b bg-[#261d0c] border-[#d99b26]/65 text-[#fde68a] flex items-center justify-between gap-2 text-[11.5px]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 text-[#d99b26] shrink-0" />
              <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#d99b26]/20 shrink-0">
                No-Reflow
              </span>
              <span className="truncate font-medium">
                MICROVASCULAR NO-REFLOW (TIMI {hemo.timiGrade}) — Administer intracoronary Adenosine (F)
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleAdministerDrug('adenosine')}
              className="h-5 px-2.5 rounded bg-[#3b2c10] hover:bg-[#4d3915] border border-[#d99b26]/75 text-[#fde68a] text-[10.5px] font-semibold shrink-0"
            >
              Give IC Adenosine
            </button>
          </div>
        ) : complications.vasospasm.active && complications.vasospasm.severity >= 0.08 ? (
          <div
            role="status"
            className="h-7 shrink-0 px-2.5 border-b bg-[#261d0c] border-[#d99b26]/60 text-[#f5ce7a] flex items-center justify-between gap-2 text-[11.5px]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 text-[#d99b26] shrink-0" />
              <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#d99b26]/20 shrink-0">
                Vasospasm
              </span>
              <span className="truncate font-medium">
                CORONARY VASOSPASM ({complications.vasospasm.segmentName}) — Administer IC Nitroglycerin (N)
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleAdministerDrug('ntg')}
              className="h-5 px-2.5 rounded bg-[#3b2c10] hover:bg-[#4d3915] border border-[#d99b26]/75 text-[#fde68a] text-[10.5px] font-semibold shrink-0"
            >
              Give IC Nitro
            </button>
          </div>
        ) : complications.ischemia.active ? (
          <div
            role="status"
            className="h-7 shrink-0 px-2.5 border-b bg-[#261d0c] border-[#d99b26]/65 text-[#fde68a] flex items-center justify-between gap-2 text-[11.5px]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 text-[#d99b26] shrink-0" />
              <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#d99b26]/20 shrink-0">
                Ischemia
              </span>
              <span className="truncate font-medium">
                PROLONGED BALLOON ISCHEMIA ({Math.round(complications.ischemia.balloonIschemiaSec)}s) — Deflate balloon promptly to restore myocardial flow
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleSetIndeflatorAtm(0)}
              className="h-5 px-2.5 rounded bg-[#3b2c10] hover:bg-[#4d3915] border border-[#d99b26]/75 text-[#fde68a] text-[10.5px] font-semibold shrink-0"
            >
              Deflate Balloon
            </button>
          </div>
        ) : activeAlert ? (
          <div
            role="status"
            className={`h-7 shrink-0 px-2.5 border-b flex items-center justify-between gap-2 text-[11.5px] ${
              activeAlert.severity === 'critical'
                ? 'bg-[#2b1115] border-[#cf4a4a]/60 text-[#fca5a5]'
                : activeAlert.severity === 'warning'
                  ? 'bg-[#261d0c] border-[#d99b26]/55 text-[#f5ce7a]'
                  : 'bg-[#0e2119] border-[#2d936c]/55 text-[#8ee5be]'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {activeAlert.severity === 'critical' ? (
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              ) : activeAlert.severity === 'warning' ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Info className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="truncate font-medium">{activeAlert.message}</span>
            </div>
            <button
              type="button"
              onClick={dismissAlert}
              className="p-0.5 rounded hover:bg-white/10 shrink-0"
              title="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : simState.autopilotActive ? (
          <div className="h-7 shrink-0 px-2.5 bg-[#0e1724] border-b border-[#243247] flex items-center justify-between gap-3 text-[11.5px]">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[#5299d3] shrink-0" />
              <span className="font-mono text-[10px] font-bold uppercase text-[#93c5fd] shrink-0">
                Auto Demo
              </span>
              <span className="text-slate-200 truncate">{simState.autopilotPhase}</span>
            </div>
            <span className="text-[10.5px] text-slate-500 shrink-0 hidden sm:inline">
              Press any control to take over
            </span>
          </div>
        ) : allStepsComplete ? (
          <div className="h-7 shrink-0 px-2.5 bg-[#0e2119] border-b border-[#2d936c]/55 flex items-center justify-between gap-2 text-[11.5px]">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#2d936c] shrink-0" />
              <span className="font-semibold text-[#8ee5be] shrink-0">Case complete</span>
              <span className="text-slate-300 font-mono tabular-nums truncate">
                {simState.metrics.deferredPciAppropriately
                  ? `Appropriate OMT Deferral · FFR ${hemo.ffrValue.toFixed(2)}`
                  : `TIMI ${hemo.timiGrade} · Expansion ${Math.round(simState.metrics.finalStentExpansionPct)}%`}{' '}
                · Score {Math.round(simState.metrics.overallScore)}/100
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenDebrief}
              className="h-5 px-2.5 rounded bg-[#143a2b] hover:bg-[#194a36] border border-[#2d936c] text-[#a7f3d0] text-[10.5px] font-semibold shrink-0"
            >
              View Case Debrief
            </button>
          </div>
        ) : (
          <div className="h-7 shrink-0 px-2.5 bg-[#0a0f16] border-b border-[#202b3a] flex items-center justify-between gap-2 text-[11.5px]">
            <div className="flex items-center gap-2 min-w-0">
              {activeProctorStep ? (
                <>
                  <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#14283d] border border-[#2f6ea8]/60 text-[#93c5fd] shrink-0 tabular-nums">
                    Step {activeProctorIdx + 1}/{totalSteps}
                  </span>
                  <span className="font-semibold text-slate-200 shrink-0">
                    {activeProctorStep.title.replace(/^\d+\.\s*/, '')}
                  </span>
                  <span className="text-slate-600 shrink-0">—</span>
                  <span className="text-slate-400 truncate">{activeProctorStep.detail}</span>
                </>
              ) : (
                <span className="text-slate-400 truncate">
                  {cardiacCase.shortTitle} · {cardiacCase.targetVesselLabel}
                </span>
              )}
            </div>
            {guidanceCta && (
              <button
                type="button"
                onClick={guidanceCta.onClick}
                className={`h-5 px-2.5 rounded border text-[10.5px] font-semibold shrink-0 transition-colors ${
                  guidanceCta.ok
                    ? 'bg-[#113429] hover:bg-[#164234] border-[#2d936c] text-[#8ee5be]'
                    : 'bg-[#163352] hover:bg-[#1e436b] border-[#468ad4] text-[#dbeafe]'
                }`}
              >
                {guidanceCta.label}
              </button>
            )}
          </div>
        ))}

      {/* MAIN WORKSPACE: Left (~68% Fluoro + Mac-Lab) | Right (388–416px Switchable Aux Pane) */}
      <div className="relative flex-1 min-h-0 flex gap-1.5 p-1.5 overflow-hidden">
        {/* LEFT STACK: Primary Cardiac Cine Monitor + Optional Cine Replay Bar + Docked Mac-Lab */}
        <div className="flex-1 min-w-0 flex flex-col hosp-panel overflow-hidden">
          <div className="flex-1 min-h-0 relative bg-black overflow-hidden">
            <CardiacFluoroViewport
              cardiacCase={cardiacCase}
              simState={simState}
              onChangeCArm={(next) => mutateState((s) => ({ ...s, cArm: next }))}
              onCaptureCineFrame={handleCaptureCineFrame}
              replayFrameUrl={inCineReplay ? cineFrames[clampedReplayIdx] : null}
              replayLabel={
                inCineReplay ? `CINE LOOP F${clampedReplayIdx + 1}/${cineFrames.length} · 15 fps` : undefined
              }
              onExitReplay={exitCineReplay}
              calloutPins={cardiacCase.calloutPins}
              lesionAnnotation={cardiacCase.lesionAnnotation}
              className="w-full h-full"
            />
          </div>

          {/* Docked 36px 15 fps Cine Replay Scrubber (only visible during Cine Replay) */}
          {inCineReplay && (
            <div className="h-9 shrink-0 bg-[#0d121a] border-t border-[#243041] px-2.5 flex items-center gap-2.5">
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setCinePlaying((p) => !p)}
                  className={`hosp-btn h-6 w-6 px-0 ${cinePlaying ? 'hosp-btn-active' : ''}`}
                  title={cinePlaying ? 'Pause' : 'Play 15 fps loop'}
                >
                  {cinePlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCinePlaying(false);
                    setCineReplayIdx((i) =>
                      i === null ? 0 : (i - 1 + cineFrames.length) % cineFrames.length
                    );
                  }}
                  className="hosp-btn h-6 w-6 px-0"
                  title="Previous frame"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCinePlaying(false);
                    setCineReplayIdx((i) => (i === null ? 0 : (i + 1) % cineFrames.length));
                  }}
                  className="hosp-btn h-6 w-6 px-0"
                  title="Next frame"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <span className="text-[10.5px] font-mono tabular-nums text-slate-300 shrink-0">
                F{clampedReplayIdx + 1}/{cineFrames.length}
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
                aria-label="15 fps Cine Frame Scrubber"
                className="flex-1 h-1.5 accent-[#3882d6] cursor-pointer"
              />
              <button
                type="button"
                onClick={exitCineReplay}
                className="hosp-btn h-6 px-2 text-[11px] shrink-0"
              >
                <X className="w-3 h-3" />
                <span>Back to Live</span>
              </button>
            </div>
          )}

          {/* Docked 112px GE Mac-Lab Hemodynamic Strip */}
          <MacLabMonitor hemo={simState.hemo} complications={simState.complications} />
        </div>

        {/* RIGHT SWITCHABLE AUXILIARY PANE (Hidden cleanly in Blind Exam Mode!) */}
        {!isExam && (
          <aside className="w-[388px] xl:w-[416px] shrink-0 hosp-panel flex flex-col overflow-hidden">
            <div className="h-8 px-2 bg-[#0d121a] border-b border-[#243041] flex items-center justify-between gap-1.5 shrink-0">
              <div className="flex-1 min-w-0 grid grid-cols-4 gap-0.5 bg-[#080c12] border border-[#243041] rounded p-0.5">
                {(
                  [
                    ['heart3d', '3D Heart'],
                    ['ivus', 'IVUS'],
                    ['oct', 'OCT'],
                    ['stentboost', 'StentBoost'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => handleSelectAuxPanel(mode)}
                    className={`h-6 rounded-[3px] text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      simState.auxPanelMode === mode
                        ? 'bg-[#2166b8] text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {simState.auxPanelMode === 'heart3d' && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !showScctLabels;
                      setShowScctLabels(next);
                      mutateState((s) => ({ ...s, showAnnotations: next || showCalloutPins }));
                    }}
                    title="Toggle SCCT 1–18 segment labels on 3D Heart"
                    className={`h-6 px-1.5 rounded border text-[10px] font-mono inline-flex items-center gap-1 transition-colors ${
                      showScctLabels
                        ? 'bg-[#163352] border-[#468ad4] text-[#dbeafe]'
                        : 'bg-[#080c12] border-[#243041] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Tag className="w-2.5 h-2.5" />
                    <span>Seg</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !showCalloutPins;
                      setShowCalloutPins(next);
                      mutateState((s) => ({ ...s, showAnnotations: showScctLabels || next }));
                    }}
                    title="Toggle anatomical callout pins & QCA landing zone rings"
                    className={`h-6 px-1.5 rounded border text-[10px] font-mono inline-flex items-center gap-1 transition-colors ${
                      showCalloutPins
                        ? 'bg-[#163352] border-[#468ad4] text-[#dbeafe]'
                        : 'bg-[#080c12] border-[#243041] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <MapPin className="w-2.5 h-2.5" />
                    <span>Pins</span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 min-h-0 relative bg-[#070a0f] overflow-hidden">
              {simState.auxPanelMode === 'heart3d' && (
                <BeatingHeart3D
                  cardiacCase={cardiacCase}
                  simState={simState}
                  compact
                  calloutPins={cardiacCase.calloutPins}
                  lesionAnnotation={cardiacCase.lesionAnnotation}
                  anatomyMeshUrl={cardiacCase.ctAnatomyMeshUrl}
                  inlineAnatomyMeshes={cardiacCase.inlineAnatomyMeshes}
                  showScctLabels={!isExam && showScctLabels}
                  showCalloutPins={!isExam && showCalloutPins}
                  examMode={isExam}
                  className="w-full h-full"
                />
              )}
              {(simState.auxPanelMode === 'ivus' || simState.auxPanelMode === 'oct') && (
                <IvusOctViewer
                  mode={simState.auxPanelMode}
                  cardiacCase={cardiacCase}
                  simState={simState}
                  pullbackFrac={simState.imagingPullbackFrac}
                  onChangePullbackFrac={(next) =>
                    mutateState((s) => ({ ...s, imagingPullbackFrac: next }))
                  }
                  onTriggerOctFlush={handleTriggerOctFlush}
                  className="w-full h-full"
                />
              )}
              {simState.auxPanelMode === 'stentboost' && (
                <StentBoostViewer
                  cardiacCase={cardiacCase}
                  simState={simState}
                  onCaptureSnapshot={(url) => onCaptureKeyframe?.('stentboost', url)}
                  className="w-full h-full"
                />
              )}
            </div>
          </aside>
        )}

        {/* Quick Controls Overlay (valid Tailwind /95!) */}
        {controlsOpen && (
          <div className="absolute top-10 right-3 z-20 w-[310px] max-h-[calc(100%-52px)] flex flex-col rounded-lg bg-[#11161f]/95 backdrop-blur-sm border border-[#324156] shadow-[0_12px_32px_rgba(0,0,0,0.75)] overflow-hidden">
            <div className="h-8 px-3 border-b border-[#243041] flex items-center justify-between shrink-0">
              <span className="text-[12px] font-semibold text-slate-100">Quick Controls</span>
              <button
                type="button"
                onClick={() => setControlsOpen(false)}
                className="text-slate-400 hover:text-slate-100 text-base leading-none px-1"
              >
                ×
              </button>
            </div>
            <div className="overflow-y-auto p-2.5 space-y-1">
              {[
                { keys: '1 – 5', desc: 'Guide · Wire · Pre-Dil · DES Stent · NC Balloon' },
                { keys: 'W / S · ↑ / ↓', desc: 'Advance / retract active device (Shift = fine)' },
                { keys: 'A / D · ← / →', desc: 'Torque 0.014″ wire J-tip at branches' },
                { keys: 'Space · C · X · R', desc: 'Fluoro · Inject · 15f Cine · DCR Roadmap' },
                { keys: '[ / ] · 0', desc: 'Indeflator −2/+2 ATM · 0 quick-release deflate' },
                { keys: 'E · F · N · H', desc: 'Equalize/iFR · Adenosine (FFR) · Nitro · Breath-Hold' },
                { keys: 'P · Mouse', desc: 'Auto Demo · Drag monitor = LAO/CRAN · Wheel = FOV' },
              ].map((row) => (
                <div key={row.keys} className="px-2 py-1 rounded bg-[#0c1118] border border-[#243041]">
                  <div className="font-mono text-[10.5px] font-semibold text-[#93c5fd]">{row.keys}</div>
                  <div className="text-[11px] text-slate-300 leading-snug">{row.desc}</div>
                </div>
              ))}
            </div>
            <div className="px-3 py-1.5 border-t border-[#243041] flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => {
                  setControlsOpen(false);
                  onOpenHelp();
                }}
                className="text-[11.5px] font-semibold text-[#93c5fd] hover:text-white underline underline-offset-2"
              >
                Full clinical guide →
              </button>
            </div>
          </div>
        )}

        {/* Guided Proctor Drawer */}
        {proctorOpen && !isExam && (
          <div className="absolute top-10 right-3 z-20 w-[290px] max-h-[calc(100%-52px)] flex flex-col rounded-lg bg-[#11161f]/95 backdrop-blur-sm border border-[#324156] shadow-[0_12px_32px_rgba(0,0,0,0.75)] overflow-hidden">
            <div className="h-8 px-3 border-b border-[#243041] flex items-center justify-between shrink-0">
              <span className="text-[12px] font-semibold text-slate-100">
                Guided Proctor{' '}
                <span className="font-mono text-slate-400 tabular-nums">
                  {completedSteps}/{totalSteps}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setProctorOpen(false)}
                className="text-slate-400 hover:text-slate-100 text-base leading-none px-1"
              >
                ×
              </button>
            </div>
            <div className="overflow-y-auto p-2 space-y-1">
              {proctorSteps.map((step, idx) => (
                <div
                  key={step.id}
                  className={`px-2 py-1.5 rounded border flex items-start gap-2 ${
                    step.completed
                      ? 'bg-[#10281f] border-[#2d936c]/55'
                      : step.active
                        ? 'bg-[#163352] border-[#468ad4]'
                        : 'bg-[#0c1118] border-[#243041]'
                  }`}
                >
                  <span
                    className={`mt-[1px] w-4 h-4 rounded-full shrink-0 flex items-center justify-center text-[9.5px] font-mono ${
                      step.completed
                        ? 'bg-[#2d936c] text-white'
                        : step.active
                          ? 'bg-[#5299d3] text-[#081018] font-bold'
                          : 'bg-[#18202d] text-slate-500'
                    }`}
                  >
                    {step.completed ? <Check className="w-2.5 h-2.5" /> : idx + 1}
                  </span>
                  <div className="min-w-0 leading-tight">
                    <div
                      className={`text-[11.5px] font-semibold ${
                        step.completed || step.active ? 'text-slate-100' : 'text-slate-400'
                      }`}
                    >
                      {step.title.replace(/^\d+\.\s*/, '')}
                    </div>
                    {step.active && !step.completed && (
                      <div className="text-[10.5px] text-slate-300 mt-0.5 leading-snug">{step.detail}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 136px 4-Zone Tableside Cath Lab Console */}
      <div className="h-[136px] shrink-0 p-1.5 bg-[#0a0e14] border-t border-[#243041]">
        <CathLabDeck
          cardiacCase={cardiacCase}
          simState={simState}
          cArmOpen={cArmOpen}
          onToggleCArm={() => setCArmOpen((v) => !v)}
          onSelectDevice={handleSelectDevice}
          onSetAdvanceSpeed={(speed) => {
            if (Math.abs(speed) > 0) {
              exitCineReplay();
              if (simStateRef.current.autopilotActive) {
                mutateState((s) => ({ ...s, autopilotActive: false, autopilotPhase: 'Manual Takeover' }));
              }
            }
            deckAdvanceSpeedRef.current = speed;
          }}
          onStepAdvanceMm={handleStepAdvanceMm}
          onSetTorqueSpeed={(degPerSec) => {
            if (Math.abs(degPerSec) > 0 && simStateRef.current.autopilotActive) {
              mutateState((s) => ({ ...s, autopilotActive: false, autopilotPhase: 'Manual Takeover' }));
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

      {/* Floating C-Arm & Working Views Popover (valid Tailwind /95!) */}
      {cArmOpen && (
        <div className="absolute right-2 bottom-[144px] z-30 w-[438px] max-w-[95vw] max-h-[calc(100%-156px)] flex flex-col rounded-lg bg-[#11161f]/95 backdrop-blur-sm border border-[#324156] shadow-[0_16px_42px_rgba(0,0,0,0.75)] overflow-hidden">
          <div className="h-9 px-3 border-b border-[#243041] flex items-center justify-between shrink-0">
            <span className="text-[12.5px] font-semibold text-slate-100">
              C-Arm Working Views &amp; ALARA
            </span>
            <button
              type="button"
              onClick={() => setCArmOpen(false)}
              className="w-6 h-6 rounded flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-[#1c2433]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-y-auto p-3 space-y-3">
            {/* 6 One-Click Coronary Working Views with Dose Multipliers */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="hosp-zone-label">Standard Coronary Projections</span>
                {!isExam && cardiacCase.defaultView.viewName && (
                  <span className="text-[10px] font-mono text-[#8ee5be] truncate">
                    Optimal: {cardiacCase.defaultView.viewName}
                    {cardiacCase.lesionAnnotation?.qca
                      ? ` (${cardiacCase.lesionAnnotation.qca.optimalViewForeshorteningPct}% fs)`
                      : ''}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {CARDIAC_WORKING_VIEWS.map((view) => {
                  const matched =
                    Math.abs(cArm.laoRaoDeg - view.laoRaoDeg) <= 2 &&
                    Math.abs(cArm.cranCaudDeg - view.cranCaudDeg) <= 2;
                  const steepDose = view.doseMultiplier >= 2.5;
                  return (
                    <button
                      key={view.id}
                      type="button"
                      title={`${view.label} (${formatLaoRao(view.laoRaoDeg)} ${formatCranCaud(view.cranCaudDeg)}) — ${view.targetNote}`}
                      onClick={() =>
                        mutateState((s) => ({
                          ...s,
                          cArm: {
                            ...s.cArm,
                            laoRaoDeg: view.laoRaoDeg,
                            cranCaudDeg: view.cranCaudDeg,
                            panX: 0,
                            panY: 0,
                            viewName: view.shortLabel,
                          },
                        }))
                      }
                      className={`hosp-btn h-8 px-2 justify-between text-[11px] ${
                        matched ? 'hosp-btn-active' : ''
                      }`}
                    >
                      <span className="font-semibold truncate">{view.shortLabel}</span>
                      <span
                        className={`font-mono text-[9.5px] px-1 rounded shrink-0 ${
                          steepDose
                            ? 'bg-[#2b210e] text-[#f5ce7a]'
                            : 'bg-[#0b1017] text-slate-400'
                        }`}
                      >
                        {view.doseMultiplier.toFixed(1)}×
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Fine C-Arm Angles, FOV & Collimation */}
            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
              <div>
                <div className="flex justify-between text-[11px] mb-1">
                  <span className="text-slate-400">LAO / RAO</span>
                  <span className="font-mono text-slate-100 tabular-nums">
                    {formatLaoRao(cArm.laoRaoDeg)}
                  </span>
                </div>
                <input
                  type="range"
                  min={-60}
                  max={60}
                  step={1}
                  value={Math.round(cArm.laoRaoDeg)}
                  onChange={(e) =>
                    mutateState((s) => ({
                      ...s,
                      cArm: { ...s.cArm, laoRaoDeg: Number(e.target.value), viewName: undefined },
                    }))
                  }
                  className="w-full h-1.5 accent-[#3882d6] cursor-pointer"
                />
              </div>
              <div>
                <div className="flex justify-between text-[11px] mb-1">
                  <span className="text-slate-400">CRAN / CAUD</span>
                  <span className="font-mono text-slate-100 tabular-nums">
                    {formatCranCaud(cArm.cranCaudDeg)}
                  </span>
                </div>
                <input
                  type="range"
                  min={-40}
                  max={45}
                  step={1}
                  value={Math.round(cArm.cranCaudDeg)}
                  onChange={(e) =>
                    mutateState((s) => ({
                      ...s,
                      cArm: { ...s.cArm, cranCaudDeg: Number(e.target.value), viewName: undefined },
                    }))
                  }
                  className="w-full h-1.5 accent-[#3882d6] cursor-pointer"
                />
              </div>

              <div>
                <div className="text-[11px] text-slate-400 mb-1">Field of View</div>
                <div className="grid grid-cols-4 gap-1">
                  {FOV_OPTIONS.map((fov) => (
                    <button
                      key={fov}
                      type="button"
                      onClick={() => mutateState((s) => ({ ...s, cArm: { ...s.cArm, fovCm: fov } }))}
                      className={`hosp-btn h-7 px-0 text-[10.5px] font-mono ${
                        Math.round(cArm.fovCm) === fov ? 'hosp-btn-active' : ''
                      }`}
                    >
                      {fov}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[11px] mb-1">
                  <span className="text-slate-400">Collimation X / Y</span>
                  <span className="font-mono text-slate-300 tabular-nums">
                    {Math.round(cArm.collimationX * 100)} / {Math.round(cArm.collimationY * 100)}%
                  </span>
                </div>
                <div className="space-y-1.5">
                  <input
                    type="range"
                    min={0}
                    max={0.38}
                    step={0.02}
                    value={cArm.collimationX}
                    onChange={(e) =>
                      mutateState((s) => ({
                        ...s,
                        cArm: { ...s.cArm, collimationX: Number(e.target.value) },
                      }))
                    }
                    className="w-full h-1.5 accent-[#d99b26] cursor-pointer"
                  />
                  <input
                    type="range"
                    min={0}
                    max={0.38}
                    step={0.02}
                    value={cArm.collimationY}
                    onChange={(e) =>
                      mutateState((s) => ({
                        ...s,
                        cArm: { ...s.cArm, collimationY: Number(e.target.value) },
                      }))
                    }
                    className="w-full h-1.5 accent-[#d99b26] cursor-pointer"
                  />
                </div>
              </div>
            </div>

            {/* Breath-Hold & Live ALARA PSD Box */}
            <div className="rounded-md bg-[#0c1118] border border-[#243041] p-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleToggleBreathHold}
                title="Pause diaphragmatic respiratory excursion during delicate stent placement (H)"
                className={`hosp-btn h-7 px-2.5 text-[11px] ${
                  simState.kinematics.breathHoldActive ? 'hosp-btn-active' : ''
                }`}
              >
                <Wind className="w-3.5 h-3.5" />
                <span>
                  {simState.kinematics.breathHoldActive ? 'Breath-Hold ON' : 'Breath-Hold'}
                </span>
                <span className="font-mono text-[9.5px] opacity-60">H</span>
              </button>

              <div className="text-right min-w-0">
                <span
                  className={`inline-block px-2 py-0.5 rounded border font-mono text-[10.5px] font-semibold tabular-nums ${
                    psdMgy >= 2000
                      ? 'border-[#cf4a4a]/75 bg-[#2c1216] text-[#fca5a5]'
                      : psdMgy >= 1000
                        ? 'border-[#d99b26]/70 bg-[#261d0c] text-[#f5ce7a]'
                        : 'border-[#2c384b] bg-[#141c28] text-slate-300'
                  }`}
                >
                  ALARA PSD {psdMgy} mGy
                </span>
                {skinDose.alaraAdvice && (
                  <div className="text-[10px] text-[#f5ce7a] truncate mt-0.5">{skinDose.alaraAdvice}</div>
                )}
              </div>
            </div>
          </div>

          {/* Drawer Footer: Quiet Crisis Drills + 2-Click Reset Guard */}
          <div className="px-3 py-2 border-t border-[#243041] flex items-center justify-between gap-2 shrink-0">
            {confirmReset ? (
              <span className="text-[11px] text-[#fca5a5]">Click again within 3s to reset case</span>
            ) : (
              <div className="flex items-center gap-1">
                {(
                  [
                    ['damping', 'Damp'],
                    ['vasospasm', 'Spasm'],
                    ['no_reflow', 'No-Reflow'],
                    ['perforation', 'Perf.'],
                  ] as const
                ).map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    disabled={isExam || simState.autopilotActive}
                    onClick={() => handleTriggerDrill(kind)}
                    title={
                      isExam
                        ? 'Crisis drills disabled in Blind Exam Mode'
                        : `Trigger ${label} crisis drill`
                    }
                    className="hosp-btn h-7 px-1.5 text-[10.5px] text-slate-300"
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={handleResetCaseClick}
              className={`hosp-btn h-7 px-2.5 text-[11px] shrink-0 ${
                confirmReset
                  ? 'bg-[#7f1d1d] border-[#ef4444] text-white hover:bg-[#991b1b]'
                  : 'hosp-btn-danger'
              }`}
            >
              <RotateCcw className="w-3 h-3" />
              <span>{confirmReset ? 'Confirm Reset?' : 'Reset Case'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
