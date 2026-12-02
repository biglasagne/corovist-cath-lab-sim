/**
 * Vasa Calm 3-Group Cardiology Control Dock.
 *
 * Left to right:
 *   1. Equipment (`1–5` coaxial PCI stack with concise labels & plain status)
 *   2. Move & Steer (`Pull back [S]`, `Advance [W]`, high-contrast J-Tip dial `[A]/[D]` + optional Precision strip)
 *   3. Actions (contextual `Balloon pressure (ATM)` strip + 2×3 core cardiology actions)
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Play,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import type {
  CardiacCase,
  CardiacSimulationState,
  GuideSeatingStatus,
  PciDeviceId,
} from '../types/coronary';
import {
  CARDIAC_ACTION_META,
  PCI_DEVICE_META,
  PCI_DEVICE_ORDER,
} from '../data/cardiacGlossary';
import type { CardiacCoachTarget } from './procedureTypes';
import { Button, Kbd, SectionLabel, cx } from './coroUi';

export interface CathLabDeckProps {
  cardiacCase: CardiacCase;
  simState: CardiacSimulationState;
  /** Coach targets to highlight with gentle `.cv-next` pulse. */
  highlight?: ReadonlyArray<CardiacCoachTarget>;
  /** Reveals fine ±2 mm step buttons, spring-return speed lever, and manual X-ray [Space] pedal. */
  precision?: boolean;
  /** True once a 15 fps cine run is recorded and ready to replay. */
  canReplay?: boolean;
  onReplay?: () => void;
  replayActive?: boolean;
  onSelectDevice: (deviceId: PciDeviceId) => void;
  onSetAdvanceSpeed: (speedMmPerSec: number) => void;
  onStepAdvanceMm: (deltaMm: number) => void;
  onSetTorqueSpeed: (degPerSec: number) => void;
  onRotateTorqueDelta: (deltaDeg: number) => void;
  onPedalChange: (down: boolean) => void;
  onSetInjecting: (injecting: boolean) => void;
  onTriggerCine: () => void;
  onToggleRoadmap: () => void;
  onSetIndeflatorAtm: (targetAtm: number) => void;
  onStepIndeflatorAtm: (deltaAtm: number) => void;
  onEqualizeWire: () => void;
  onAdministerDrug: (drug: 'ntg' | 'adenosine') => void;
  onDeferPciOmt: () => void;
}

/* -------------------------------------------------------------------------- */
/* Constants & helpers                                                         */
/* -------------------------------------------------------------------------- */

const BUTTON_ADVANCE_MM_PER_SEC = 18;
const LEVER_MAX_MM_PER_SEC = 24;
const LEVER_DEAD_ZONE = 0.08;
const STEP_MM = 2;
const STEER_TAP_MS = 180;
const STEER_TAP_DEG = 15;
const STEER_HOLD_DEG_PER_SEC = 145;

const CARD_CLS = 'cv-card flex min-h-0 min-w-0 flex-col p-2.5 overflow-hidden';
const CARD_HEADER = 'h-5 shrink-0';

const DOCK_DEVICE_LABEL: Record<PciDeviceId, string> = {
  guide: 'Guide',
  wire: 'Wire',
  balloon: 'Balloon',
  stent: 'Stent',
  nc_balloon: 'NC Balloon',
};

const SEATING_LABEL: Record<GuideSeatingStatus, { text: string; cls: string }> = {
  unengaged: { text: 'Aorta', cls: 'text-ink-3' },
  coaxial: { text: 'Seated', cls: 'text-accent' },
  deep_seated: { text: 'Deep', cls: 'text-warn' },
  damped: { text: 'Damped', cls: 'text-warn' },
  ventricularized: { text: 'Vent.', cls: 'text-danger' },
  kicked_out: { text: 'Backed out', cls: 'text-danger' },
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/* -------------------------------------------------------------------------- */
/* Held-key mirror so live W/S/A/D/C/Space presses light up matching controls  */
/* -------------------------------------------------------------------------- */

type HeldKey = 'advance' | 'retract' | 'steerLeft' | 'steerRight' | 'contrast' | 'xray';
const NO_KEYS: ReadonlySet<HeldKey> = new Set<HeldKey>();

function heldKeyFor(e: KeyboardEvent): HeldKey | null {
  if (e.code === 'Space') return 'xray';
  switch (e.key.toLowerCase()) {
    case 'w':
    case 'arrowup':
      return 'advance';
    case 's':
    case 'arrowdown':
      return 'retract';
    case 'a':
    case 'arrowleft':
      return 'steerLeft';
    case 'd':
    case 'arrowright':
      return 'steerRight';
    case 'c':
      return 'contrast';
    default:
      return null;
  }
}

function useHeldKeys(): ReadonlySet<HeldKey> {
  const [held, setHeld] = useState<ReadonlySet<HeldKey>>(NO_KEYS);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      const key = heldKeyFor(e);
      if (!key) return;
      setHeld((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const key = heldKeyFor(e);
      if (!key) return;
      setHeld((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    };
    const onBlur = () => setHeld((prev) => (prev.size === 0 ? prev : NO_KEYS));

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  return held;
}

/* -------------------------------------------------------------------------- */
/* Non-sticking HoldButton with pointer capture                                */
/* -------------------------------------------------------------------------- */

interface HoldButtonProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    | 'onClick'
    | 'onPointerDown'
    | 'onPointerUp'
    | 'onPointerCancel'
    | 'onPointerLeave'
    | 'onLostPointerCapture'
    | 'onKeyDown'
    | 'onKeyUp'
    | 'onBlur'
    | 'onContextMenu'
  > {
  onHoldStart: () => void;
  onHoldEnd: (committed: boolean) => void;
  held?: boolean;
}

function HoldButton({
  onHoldStart,
  onHoldEnd,
  held,
  className,
  children,
  ...rest
}: HoldButtonProps) {
  const sourceRef = useRef<number | 'key' | null>(null);
  const startRef = useRef(onHoldStart);
  startRef.current = onHoldStart;
  const endRef = useRef(onHoldEnd);
  endRef.current = onHoldEnd;
  const [pressed, setPressed] = useState(false);

  const begin = (source: number | 'key'): boolean => {
    if (sourceRef.current !== null) return false;
    sourceRef.current = source;
    setPressed(true);
    startRef.current();
    return true;
  };

  const finish = (committed: boolean) => {
    if (sourceRef.current === null) return;
    sourceRef.current = null;
    setPressed(false);
    endRef.current(committed);
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  useEffect(() => {
    const onWindowBlur = () => finishRef.current(false);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('blur', onWindowBlur);
      if (sourceRef.current !== null) {
        sourceRef.current = null;
        endRef.current(false);
      }
    };
  }, []);

  return (
    <button
      type="button"
      {...rest}
      className={cx('cv-btn touch-none', (pressed || held) && '!bg-line-strong', className)}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (!begin(e.pointerId)) return;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Fallback to pointerLeave if capture unavailable.
        }
      }}
      onPointerUp={(e) => {
        if (sourceRef.current === e.pointerId) finish(true);
      }}
      onPointerCancel={(e) => {
        if (sourceRef.current === e.pointerId) finish(false);
      }}
      onLostPointerCapture={(e) => {
        if (sourceRef.current === e.pointerId) finish(false);
      }}
      onPointerLeave={(e) => {
        if (sourceRef.current === e.pointerId && !e.currentTarget.hasPointerCapture(e.pointerId)) {
          finish(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.repeat) {
          e.preventDefault();
          begin('key');
        }
      }}
      onKeyUp={(e) => {
        if (e.key === 'Enter' && sourceRef.current === 'key') finish(true);
      }}
      onBlur={() => {
        if (sourceRef.current === 'key') finish(false);
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Compact action tile face                                                    */
/* -------------------------------------------------------------------------- */

const ACTION_TILE = 'h-auto min-w-0 flex-col items-stretch justify-center !gap-0 px-2 py-1 text-left';

function ActionFace({
  label,
  shortcut,
  state,
  stateClass,
}: {
  label: string;
  shortcut?: string;
  state?: React.ReactNode;
  stateClass?: string;
}) {
  return (
    <>
      <span className="flex w-full items-center justify-between gap-1">
        <span className="min-w-0 truncate text-12 font-medium leading-4">{label}</span>
        {shortcut ? <Kbd>{shortcut}</Kbd> : null}
      </span>
      {state ? (
        <span className={cx('w-full truncate text-11 font-normal leading-4', stateClass ?? 'text-ink-2')}>
          {state}
        </span>
      ) : null}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Main 3-Group Dock                                                           */
/* -------------------------------------------------------------------------- */

export const CathLabDeck: React.FC<CathLabDeckProps> = ({
  cardiacCase,
  simState,
  highlight,
  precision = false,
  canReplay = false,
  onReplay,
  replayActive = false,
  onSelectDevice,
  onSetAdvanceSpeed,
  onStepAdvanceMm,
  onSetTorqueSpeed,
  onRotateTorqueDelta,
  onPedalChange,
  onSetInjecting,
  onTriggerCine,
  onToggleRoadmap,
  onSetIndeflatorAtm,
  onStepIndeflatorAtm,
  onEqualizeWire,
  onAdministerDrug,
  onDeferPciOmt,
}) => {
  const { coaxial, contrast, hemo, lesion, complications, metrics, examMode } = simState;
  const graph = cardiacCase.graph;
  const activeId = coaxial.activeDevice;
  const activeDev = coaxial.devices[activeId];
  const wireActive = activeId === 'wire';
  const isExam = Boolean(examMode);
  const balloonOrStentActive =
    activeId === 'balloon' || activeId === 'stent' || activeId === 'nc_balloon';

  const heldKeys = useHeldKeys();
  const isNext = (target: CardiacCoachTarget): boolean => Boolean(highlight?.includes(target));

  // Spring-return proportional lever (precision mode)
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingTrackRef = useRef(false);
  const [throttle, setThrottle] = useState(0);

  // Rotary J-tip torque dial + tap-vs-hold A/D buttons
  const dialRef = useRef<SVGSVGElement | null>(null);
  const lastDialAngleRef = useRef<number | null>(null);
  const torquePressRef = useRef<{
    dir: -1 | 1;
    downAt: number;
    timer: number | null;
    holding: boolean;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (torquePressRef.current?.timer != null) {
        window.clearTimeout(torquePressRef.current.timer);
      }
    };
  }, []);

  const handleSteerDown = (dir: -1 | 1) => {
    if (torquePressRef.current?.timer != null) {
      window.clearTimeout(torquePressRef.current.timer);
    }
    const rec = {
      dir,
      downAt: performance.now(),
      timer: window.setTimeout(() => {
        if (torquePressRef.current === rec) {
          rec.holding = true;
          onSetTorqueSpeed(dir * STEER_HOLD_DEG_PER_SEC);
        }
      }, STEER_TAP_MS),
      holding: false,
    };
    torquePressRef.current = rec;
  };

  const handleSteerUp = (dir: -1 | 1, commitTap: boolean) => {
    const rec = torquePressRef.current;
    torquePressRef.current = null;
    if (rec?.timer != null) window.clearTimeout(rec.timer);
    if (rec?.holding) {
      onSetTorqueSpeed(0);
    } else if (commitTap && rec && rec.dir === dir && performance.now() - rec.downAt < STEER_TAP_MS) {
      onRotateTorqueDelta(dir * STEER_TAP_DEG);
    } else {
      onSetTorqueSpeed(0);
    }
  };

  const updateThrottle = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const rel = ((clientX - rect.left) / rect.width) * 2 - 1;
      const clamped = Math.max(-1, Math.min(1, rel));
      const v = Math.abs(clamped) < LEVER_DEAD_ZONE ? 0 : clamped;
      setThrottle(v);
      onSetAdvanceSpeed(v * LEVER_MAX_MM_PER_SEC);
    },
    [onSetAdvanceSpeed]
  );

  const releaseThrottle = () => {
    if (!draggingTrackRef.current) return;
    draggingTrackRef.current = false;
    setThrottle(0);
    onSetAdvanceSpeed(0);
  };

  const pointerAngle = (clientX: number, clientY: number): number | null => {
    const svg = dialRef.current;
    if (!svg) return null;
    const r = svg.getBoundingClientRect();
    return (
      (Math.atan2(clientY - (r.top + r.height / 2), clientX - (r.left + r.width / 2)) * 180) /
      Math.PI
    );
  };

  // Telemetry & device context
  const forceN = Math.max(0, Math.min(15, coaxial.hapticForceN));
  const forceHazard = activeDev.buckling || forceN >= 8.5;
  const forceCaution = !forceHazard && forceN >= 4.5;

  const torque = Math.round(((activeDev.torqueDeg % 360) + 360) % 360);
  const bif = coaxial.upcomingBifurcation;
  const validBif =
    !isExam && wireActive && bif !== null && bif.parentName !== bif.selectedBranchName;
  const goodBifAlign = validBif && bif.alignmentScore > 0.45;
  const steerNext = isNext('steerLeft') || isNext('steerRight');

  const seatInfo = SEATING_LABEL[coaxial.guideSeating.status];
  const activeMeta = PCI_DEVICE_META[activeId];
  const activeNode = graph.nodes[activeDev.tipNodeId];
  const activeWhere =
    activeId === 'guide'
      ? seatInfo.text
      : activeDev.inserted
        ? activeNode?.segmentName ?? 'Aorta'
        : 'Ready';

  // Indeflator calculations
  const ind = coaxial.indeflator;
  const isNc = activeId === 'nc_balloon';
  const nomAtm = activeDev.nominalAtm ?? (activeId === 'balloon' ? 10 : 12);
  const rbpAtm = activeDev.rbpAtm ?? (isNc ? 20 : activeId === 'stent' ? 18 : 16);
  const primaryInflateAtm = isNc ? 18 : nomAtm;
  const primaryInflateLabel = isNc ? '18 ATM' : `Nom (${nomAtm})`;
  const atmPct = Math.max(0, Math.min(100, (ind.pressureAtm / 22) * 100));
  const overRbp = ind.pressureAtm > rbpAtm + 0.2;
  const showDogBone = ind.dogBoning > 0.22;
  const showBalloonStrip =
    balloonOrStentActive ||
    ind.pressureAtm > 0.5 ||
    isNext('inflate') ||
    isNext('deflate') ||
    isNext('indeflator');

  const ffrMeasured =
    hemo.hyperemiaActiveSec > 0 || metrics.warnings.some((w) => w.code === 'IC_ADENOSINE');
  const showDeferAction =
    !lesion.stented &&
    (Boolean(cardiacCase.shouldDeferPci) ||
      (ffrMeasured && hemo.ffrValue > 0.8 && hemo.pressureWireDistal)) &&
    (metrics.physiologyAssessed || hemo.pressureWireDistal || isNext('defer'));

  const cineOn = contrast.cineActive || simState.fluoroMode === 'cine';
  const roadmapOn = simState.fluoroMode === 'roadmap';

  const forceReadout = forceHazard ? (
    <span className="inline-flex items-center gap-1 font-medium text-danger cv-alarm">
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      High force · {forceN.toFixed(1)} N
    </span>
  ) : forceCaution ? (
    <span className="text-warn">Tip force {forceN.toFixed(1)} N</span>
  ) : (
    <span>
      Tip force <span className="font-mono text-ink-1">{forceN.toFixed(1)} N</span>
    </span>
  );

  return (
    <section
      aria-label="Cath Lab Controls"
      className="grid h-full select-none grid-cols-[1.32fr_1.06fr_1.48fr] gap-2 overflow-hidden"
      onMouseDown={(e) => {
        // Never trap focus inside dock buttons so Space / W / S / A / D reach the live simulator.
        e.preventDefault();
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && isTypingTarget(focused)) focused.blur();
      }}
    >
      {/* ------------------------------------------------------------------ */}
      {/* GROUP 1 · EQUIPMENT (1–5 Coaxial PCI Stack)                         */}
      {/* ------------------------------------------------------------------ */}
      <div className={CARD_CLS}>
        <SectionLabel
          className={CARD_HEADER}
          right={
            <span title="Selected equipment and current tip location">
              <span className="text-ink-2">{activeMeta.short}</span> ·{' '}
              <span className={activeId === 'guide' ? seatInfo.cls : 'text-ink-1'}>
                {activeWhere}
              </span>
            </span>
          }
        >
          Equipment
        </SectionLabel>

        <div className="mt-1.5 grid min-h-0 flex-1 grid-cols-5 gap-1.5">
          {PCI_DEVICE_ORDER.map((id) => {
            const meta = PCI_DEVICE_META[id];
            const dev = coaxial.devices[id];
            const isActive = activeId === id;
            const next = !isActive && isNext(`device:${id}`);
            const where = dev.inserted ? graph.nodes[dev.tipNodeId]?.segmentName : undefined;

            let stateWord: string | null = null;
            let stateTone = 'text-ink-2';
            if (id === 'guide') {
              stateWord = seatInfo.text;
              stateTone = seatInfo.cls;
            } else if (id === 'stent' && coaxial.deployedStent?.present) {
              const exp = Math.round(coaxial.deployedStent.expansionPct);
              stateWord = `${exp}% open`;
              stateTone = exp >= 90 ? 'text-accent' : 'text-warn';
            } else if (
              (id === 'balloon' || id === 'stent' || id === 'nc_balloon') &&
              ind.connectedDevice === id &&
              ind.pressureAtm > 0.5
            ) {
              stateWord = `${ind.pressureAtm.toFixed(0)} ATM`;
              stateTone = overRbp ? 'text-danger' : 'text-warn';
            } else if (id === 'wire' && hemo.pressureWireDistal) {
              stateWord = 'Crossed';
              stateTone = 'text-accent';
            }

            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectDevice(id)}
                aria-pressed={isActive}
                aria-label={`${meta.name}, key ${meta.key}${stateWord ? `, ${stateWord}` : ''}`}
                title={`${meta.clinical}. ${meta.purpose} ${
                  dev.inserted ? `Tip: ${where ?? 'Aorta'}.` : 'On standby.'
                } Press ${meta.key}.`}
                className={cx(
                  'flex min-h-0 min-w-0 flex-col justify-between rounded-control px-2 py-1.5 text-left transition-colors',
                  isActive
                    ? 'cv-btn-on'
                    : next
                      ? 'cv-next text-ink-1'
                      : 'bg-surface-2 text-ink-1 hover:bg-surface-3'
                )}
              >
                <span className="flex items-center justify-between gap-1">
                  <span className={cx('font-mono text-11', isActive ? 'text-ink-2' : 'text-ink-3')}>
                    {meta.key}
                  </span>
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full border-[1.5px]"
                    style={{
                      borderColor: meta.color,
                      backgroundColor: dev.inserted ? meta.color : 'transparent',
                    }}
                  />
                </span>

                <span className="min-w-0">
                  <span className="block truncate text-13 font-medium leading-[17px]">
                    {DOCK_DEVICE_LABEL[id]}
                  </span>
                  {stateWord ? (
                    <span className={cx('mt-0.5 block truncate text-11 leading-tight', stateTone)}>
                      {stateWord}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* GROUP 2 · MOVE & STEER                                              */}
      {/* ------------------------------------------------------------------ */}
      <div className={CARD_CLS}>
        <SectionLabel
          className={CARD_HEADER}
          right={
            <span className="inline-flex items-center gap-2" title="Tactile tip resistance against vessel wall or plaque">
              {precision ? (
                <span className="inline-block h-1 w-10 overflow-hidden rounded-full bg-surface-3 align-middle">
                  <span
                    className={cx(
                      'block h-full',
                      forceHazard ? 'bg-danger' : forceCaution ? 'bg-warn' : 'bg-accent'
                    )}
                    style={{ width: `${Math.max(4, (forceN / 15) * 100)}%` }}
                  />
                </span>
              ) : null}
              {forceReadout}
            </span>
          }
        >
          Move &amp; Steer
        </SectionLabel>

        <div className="mt-1.5 flex min-h-0 flex-1 items-stretch gap-1.5">
          <HoldButton
            onHoldStart={() => onSetAdvanceSpeed(-BUTTON_ADVANCE_MM_PER_SEC)}
            onHoldEnd={() => onSetAdvanceSpeed(0)}
            held={heldKeys.has('retract')}
            title={`${CARDIAC_ACTION_META.retract.hint} (${CARDIAC_ACTION_META.retract.clinical})`}
            className={cx('h-auto min-w-0 flex-1 flex-col !gap-0.5 px-1.5', isNext('retract') && 'cv-next')}
          >
            <span className="flex items-center gap-1 text-13 font-medium">
              <ArrowDown className="h-3.5 w-3.5 shrink-0 text-ink-2" aria-hidden="true" />
              <span className="truncate">{CARDIAC_ACTION_META.retract.label}</span>
            </span>
            <span className="flex items-center gap-1 text-11 font-normal text-ink-2">
              Hold <Kbd>S</Kbd>
            </span>
          </HoldButton>

          <HoldButton
            onHoldStart={() => onSetAdvanceSpeed(BUTTON_ADVANCE_MM_PER_SEC)}
            onHoldEnd={() => onSetAdvanceSpeed(0)}
            held={heldKeys.has('advance')}
            title={`${CARDIAC_ACTION_META.advance.hint} (${CARDIAC_ACTION_META.advance.clinical})`}
            className={cx('h-auto min-w-0 flex-1 flex-col !gap-0.5 px-1.5', isNext('advance') && 'cv-next')}
          >
            <span className="flex items-center gap-1 text-13 font-medium">
              <ArrowUp className="h-3.5 w-3.5 shrink-0 text-ink-2" aria-hidden="true" />
              <span className="truncate">{CARDIAC_ACTION_META.advance.label}</span>
            </span>
            <span className="flex items-center gap-1 text-11 font-normal text-ink-2">
              Hold <Kbd>W</Kbd>
            </span>
          </HoldButton>

          {/* Compact Machined J-Tip Wire Torque Dial */}
          <div
            className={cx(
              'flex w-[112px] shrink-0 items-stretch gap-1 transition-opacity',
              !wireActive && !steerNext && 'opacity-50'
            )}
            title={
              wireActive
                ? `Drag the dial or tap A / D to steer the 0.014″ wire J-tip (${torque}°)`
                : 'Select Coronary wire (2) to steer J-tip at branches'
            }
          >
            <HoldButton
              onHoldStart={() => handleSteerDown(-1)}
              onHoldEnd={(committed) => handleSteerUp(-1, committed)}
              held={heldKeys.has('steerLeft')}
              aria-label="Torque wire counter-clockwise (A)"
              className={cx('h-auto w-6 shrink-0 flex-col !gap-0.5 px-0', isNext('steerLeft') && 'cv-next')}
            >
              <RotateCcw className="h-3 w-3 text-ink-2" aria-hidden="true" />
              <Kbd>A</Kbd>
            </HoldButton>

            <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5">
              <div
                className={cx(
                  'flex h-11 w-11 items-center justify-center rounded-full border bg-surface-1',
                  goodBifAlign
                    ? 'border-accent'
                    : wireActive
                      ? 'border-line-strong'
                      : 'border-line'
                )}
              >
                <svg
                  ref={dialRef}
                  viewBox="0 0 100 100"
                  role="slider"
                  aria-label="Wire J-tip torque dial"
                  aria-valuemin={0}
                  aria-valuemax={359}
                  aria-valuenow={torque}
                  onPointerDown={(e) => {
                    if (e.pointerType === 'mouse' && e.button !== 0) return;
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      // ignore
                    }
                    lastDialAngleRef.current = pointerAngle(e.clientX, e.clientY);
                  }}
                  onPointerMove={(e) => {
                    if (lastDialAngleRef.current === null) return;
                    const next = pointerAngle(e.clientX, e.clientY);
                    if (next === null) return;
                    let delta = next - lastDialAngleRef.current;
                    if (delta > 180) delta -= 360;
                    if (delta < -180) delta += 360;
                    lastDialAngleRef.current = next;
                    if (Math.abs(delta) > 0.2) onRotateTorqueDelta(delta);
                  }}
                  onPointerUp={() => {
                    lastDialAngleRef.current = null;
                  }}
                  onPointerCancel={() => {
                    lastDialAngleRef.current = null;
                  }}
                  className="h-10 w-10 cursor-grab touch-none active:cursor-grabbing"
                >
                  {/* 12 subtle machined rim ticks */}
                  {Array.from({ length: 12 }).map((_, i) => {
                    const rad = (i * 30 * Math.PI) / 180;
                    const major = i % 3 === 0;
                    return (
                      <line
                        key={i}
                        x1={50 + Math.cos(rad) * (major ? 36 : 39)}
                        y1={50 + Math.sin(rad) * (major ? 36 : 39)}
                        x2={50 + Math.cos(rad) * 45}
                        y2={50 + Math.sin(rad) * 45}
                        stroke={major ? 'rgb(var(--c-ink-3))' : 'rgb(var(--c-line-strong))'}
                        strokeWidth={major ? 2.4 : 1.5}
                        strokeLinecap="round"
                      />
                    );
                  })}
                  {/* Inner machined rotor hub */}
                  <circle
                    cx="50"
                    cy="50"
                    r="28"
                    fill="rgb(var(--c-surface-2))"
                    stroke="rgb(var(--c-line-strong))"
                    strokeWidth="1.8"
                  />
                  {/* High-contrast rotating J-tip curved coronary wire hook (crisp in Vasa Ice & Midnight!) */}
                  <g transform={`rotate(${torque} 50 50)`}>
                    <path
                      d="M 50 66 L 50 32 Q 50 18 63 18"
                      fill="none"
                      stroke={
                        goodBifAlign
                          ? 'rgb(var(--c-accent))'
                          : wireActive
                            ? 'rgb(var(--c-ink-1))'
                            : 'rgb(var(--c-ink-3))'
                      }
                      strokeWidth="5.4"
                      strokeLinecap="round"
                    />
                    <circle
                      cx="63"
                      cy="18"
                      r="4.4"
                      fill={
                        goodBifAlign || wireActive
                          ? 'rgb(var(--c-accent))'
                          : 'rgb(var(--c-ink-3))'
                      }
                    />
                  </g>
                  <circle cx="50" cy="50" r="4.2" fill="rgb(var(--c-ink-3))" />
                </svg>
              </div>
              <span className="font-mono text-11 leading-none tabular-nums text-ink-2">
                {torque}°
              </span>
            </div>

            <HoldButton
              onHoldStart={() => handleSteerDown(1)}
              onHoldEnd={(committed) => handleSteerUp(1, committed)}
              held={heldKeys.has('steerRight')}
              aria-label="Torque wire clockwise (D)"
              className={cx('h-auto w-6 shrink-0 flex-col !gap-0.5 px-0', isNext('steerRight') && 'cv-next')}
            >
              <RotateCw className="h-3 w-3 text-ink-2" aria-hidden="true" />
              <Kbd>D</Kbd>
            </HoldButton>
          </div>
        </div>

        {/* Precision strip OR quiet bifurcation fork hint */}
        {precision ? (
          <div className="mt-1.5 flex h-7 shrink-0 items-center gap-1">
            <Button
              size="sm"
              className="!px-1.5 font-mono"
              title="Fine step back (−2 mm)"
              onClick={() => onStepAdvanceMm(-STEP_MM)}
            >
              −2
            </Button>
            <div
              ref={trackRef}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                draggingTrackRef.current = true;
                updateThrottle(e.clientX);
              }}
              onPointerMove={(e) => {
                if (draggingTrackRef.current) updateThrottle(e.clientX);
              }}
              onPointerUp={releaseThrottle}
              onPointerCancel={releaseThrottle}
              title="Proportional speed lever: drag left to pull back, right to advance"
              className="relative h-7 flex-1 cursor-ew-resize touch-none overflow-hidden rounded-control border border-line bg-surface-2"
            >
              <div className="absolute bottom-1 left-1/2 top-1 w-px bg-line-strong" />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-between px-2 font-mono text-11 text-ink-3">
                <span>PULL</span>
                <span>PUSH</span>
              </div>
              <div
                className="pointer-events-none absolute bottom-[3px] top-[3px] -ml-2.5 w-5 rounded-[4px] bg-ink-2"
                style={{ left: `${50 + throttle * 42}%` }}
              />
            </div>
            <Button
              size="sm"
              className="!px-1.5 font-mono"
              title="Fine step forward (+2 mm)"
              onClick={() => onStepAdvanceMm(STEP_MM)}
            >
              +2
            </Button>
            <HoldButton
              onHoldStart={() => onPedalChange(true)}
              onHoldEnd={() => onPedalChange(false)}
              held={heldKeys.has('xray') || simState.fluoroPedalDown}
              title={CARDIAC_ACTION_META.xray.hint}
              className={cx(
                'cv-btn-sm shrink-0 !px-2',
                simState.fluoroPedalDown && 'cv-btn-warn',
                isNext('xray') && 'cv-next'
              )}
            >
              <span>X-ray</span>
              <Kbd>Space</Kbd>
            </HoldButton>
          </div>
        ) : validBif ? (
          <div className="mt-1 truncate text-11 text-ink-3 shrink-0">
            Fork ahead: steering toward{' '}
            <span className={cx('font-medium', goodBifAlign ? 'text-accent' : 'text-ink-1')}>
              {bif.selectedBranchName}
            </span>
          </div>
        ) : null}
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* GROUP 3 · CATH LAB ACTIONS + CONTEXTUAL BALLOON PRESSURE (ATM)      */}
      {/* ------------------------------------------------------------------ */}
      <div className={CARD_CLS}>
        <SectionLabel
          className={CARD_HEADER}
          right={
            canReplay && onReplay ? (
              <Button
                size="sm"
                variant={replayActive ? 'on' : 'ghost'}
                className="!h-5 !px-1.5 !text-11"
                icon={<Play className="h-3 w-3" aria-hidden="true" />}
                onClick={onReplay}
                title="Replay the last 15 fps diagnostic cine run frame by frame"
              >
                Replay
              </Button>
            ) : (
              <span>
                {cineOn ? '15 fps Cine' : roadmapOn ? 'Roadmap on' : 'Ready'}
              </span>
            )
          }
        >
          Actions
        </SectionLabel>

        {/* Contextual Balloon pressure (ATM) bar when Balloon, Stent, or NC Balloon is active */}
        {showBalloonStrip ? (
          <div
            className={cx(
              'mt-1 flex shrink-0 items-center gap-1.5 rounded-control border border-line bg-surface-2 px-2 py-1',
              isNext('indeflator') && 'cv-next'
            )}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1.5 text-11 leading-tight">
                <span className="truncate font-medium text-ink-2">
                  Pressure ·{' '}
                  <span
                    className={cx(
                      'font-mono font-semibold tabular-nums',
                      overRbp ? 'text-danger cv-alarm' : ind.pressureAtm > 0.5 ? 'text-warn' : 'text-ink-1'
                    )}
                  >
                    {ind.pressureAtm.toFixed(1)}
                  </span>
                  <span className="font-mono text-ink-3"> / 22 ATM</span>
                </span>
                {overRbp ? (
                  <span className="shrink-0 font-mono text-11 font-semibold text-danger cv-alarm">
                    Over RBP!
                  </span>
                ) : showDogBone ? (
                  <span
                    className="shrink-0 rounded bg-warn/20 px-1 font-mono text-11 font-medium text-warn"
                    title="Heavy calcium is pinching the middle of the balloon (dog-boning) — post-dilate with NC balloon at 16–18 ATM"
                  >
                    Dog-boning ({Math.round(lesion.stentExpansionPct || 74)}%)
                  </span>
                ) : lesion.calciumFractured && isNc ? (
                  <span className="shrink-0 text-11 font-medium text-accent">Calcium cracked</span>
                ) : ind.pressureAtm > 0.5 ? (
                  <span className="shrink-0 font-mono text-11 text-warn">
                    {Math.round(ind.inflationDurationSec)}s
                  </span>
                ) : (
                  <span className="hidden shrink-0 font-mono text-11 text-ink-3 2xl:inline">
                    Nom {nomAtm} · RBP {rbpAtm}
                  </span>
                )}
              </div>
              <div className="relative mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3">
                <div
                  className={cx(
                    'h-full rounded-full transition-[width] duration-75',
                    overRbp ? 'bg-danger' : ind.pressureAtm >= nomAtm ? 'bg-warn' : 'bg-accent'
                  )}
                  style={{ width: `${atmPct}%` }}
                />
                <div
                  aria-hidden="true"
                  className="absolute bottom-0 top-0 w-px bg-accent/80"
                  style={{ left: `${(nomAtm / 22) * 100}%` }}
                />
                <div
                  aria-hidden="true"
                  className="absolute bottom-0 top-0 w-px bg-danger/80"
                  style={{ left: `${(rbpAtm / 22) * 100}%` }}
                />
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <Button
                size="sm"
                className="!h-6 !px-1.5 font-mono"
                title="Decrease pressure −2 ATM ([)"
                onClick={() => onStepIndeflatorAtm(-2)}
              >
                −2
              </Button>
              <Button
                size="sm"
                className="!h-6 !px-1.5 font-mono"
                title="Increase pressure +2 ATM (])"
                onClick={() => onStepIndeflatorAtm(2)}
              >
                +2
              </Button>
              <Button
                size="sm"
                variant={
                  Math.abs(ind.targetAtm - primaryInflateAtm) < 0.5 && ind.targetAtm > 0
                    ? 'warn'
                    : 'secondary'
                }
                next={isNext('inflate')}
                className="!h-6 !px-2"
                title={
                  isNc
                    ? 'Inflate NC balloon to 18 ATM to fracture calcium and fully expand stent'
                    : `Inflate to nominal ${nomAtm} ATM`
                }
                onClick={() => onSetIndeflatorAtm(primaryInflateAtm)}
              >
                {primaryInflateLabel}
              </Button>
              <Button
                size="sm"
                variant={ind.pressureAtm > 0.5 ? 'danger' : 'secondary'}
                next={isNext('deflate')}
                shortcut="0"
                className="!h-6 !px-2"
                title={CARDIAC_ACTION_META.deflate.hint}
                onClick={() => onSetIndeflatorAtm(0)}
              >
                Deflate
              </Button>
            </div>
          </div>
        ) : null}

        {/* Core 2×3 Cardiology Action Grid */}
        <div
          className={cx(
            'mt-1.5 grid min-h-0 flex-1 grid-rows-2 gap-1.5',
            showDeferAction ? 'grid-cols-3' : 'grid-cols-3'
          )}
        >
          {/* Row 1: Cine run · Roadmap · Dye puff */}
          <button
            type="button"
            onClick={onTriggerCine}
            title={`${CARDIAC_ACTION_META.cine.hint} (${CARDIAC_ACTION_META.cine.clinical})`}
            className={cx(
              'cv-btn',
              ACTION_TILE,
              cineOn && 'cv-btn-on',
              isNext('cine') && 'cv-next'
            )}
          >
            <ActionFace
              label="Cine run"
              shortcut="X"
              state={
                !showBalloonStrip
                  ? contrast.cineActive
                    ? 'Recording…'
                    : `${metrics.cineRunsCount} saved`
                  : undefined
              }
              stateClass={contrast.cineActive ? 'text-accent' : 'text-ink-3'}
            />
          </button>

          <button
            type="button"
            onClick={onToggleRoadmap}
            aria-pressed={roadmapOn}
            title={`${CARDIAC_ACTION_META.roadmap.hint} (${CARDIAC_ACTION_META.roadmap.clinical})`}
            className={cx(
              'cv-btn',
              ACTION_TILE,
              roadmapOn && 'cv-btn-on',
              isNext('roadmap') && 'cv-next'
            )}
          >
            <ActionFace
              label="Roadmap"
              shortcut="R"
              state={!showBalloonStrip ? (roadmapOn ? 'Active' : 'Off') : undefined}
              stateClass={roadmapOn ? 'text-accent' : 'text-ink-3'}
            />
          </button>

          <HoldButton
            onHoldStart={() => onSetInjecting(true)}
            onHoldEnd={() => onSetInjecting(false)}
            held={heldKeys.has('contrast') || contrast.injecting}
            title={`${CARDIAC_ACTION_META.contrast.hint} (${CARDIAC_ACTION_META.contrast.clinical})`}
            className={cx(
              ACTION_TILE,
              contrast.injecting && 'cv-btn-on',
              isNext('contrast') && 'cv-next'
            )}
          >
            <ActionFace
              label="Dye puff"
              shortcut="C"
              state={
                !showBalloonStrip
                  ? contrast.injecting
                    ? 'Injecting…'
                    : 'Hold to puff'
                  : undefined
              }
              stateClass={contrast.injecting ? 'text-accent' : 'text-ink-3'}
            />
          </HoldButton>

          {/* Row 2: iFR check · Adenosine FFR · IC Nitro (or Defer to meds when indicated) */}
          <button
            type="button"
            onClick={onEqualizeWire}
            title={`${CARDIAC_ACTION_META.ifr.hint} (${CARDIAC_ACTION_META.ifr.clinical})`}
            className={cx(
              'cv-btn',
              ACTION_TILE,
              hemo.wireEqualized && 'cv-btn-on',
              isNext('ifr') && 'cv-next'
            )}
          >
            <ActionFace
              label="iFR"
              shortcut="E"
              state={
                !showBalloonStrip
                  ? hemo.pressureWireDistal
                    ? `iFR ${hemo.ifrValue.toFixed(2)}`
                    : hemo.wireEqualized
                      ? 'Zeroed ✓'
                      : 'Check'
                  : undefined
              }
              stateClass={
                hemo.pressureWireDistal
                  ? hemo.ifrValue <= 0.89
                    ? 'text-warn'
                    : 'text-accent'
                  : 'text-ink-3'
              }
            />
          </button>

          <button
            type="button"
            onClick={() => onAdministerDrug('adenosine')}
            title={`${CARDIAC_ACTION_META.adenosine.hint} (${CARDIAC_ACTION_META.adenosine.clinical})`}
            className={cx(
              'cv-btn',
              ACTION_TILE,
              complications.noReflow.active
                ? 'cv-btn-warn cv-alarm'
                : hemo.hyperemiaActiveSec > 0
                  ? 'cv-btn-on'
                  : '',
              isNext('adenosine') && 'cv-next'
            )}
          >
            <ActionFace
              label="Stress FFR"
              shortcut="F"
              state={
                !showBalloonStrip
                  ? complications.noReflow.active
                    ? 'Treat no-reflow!'
                    : hemo.hyperemiaActiveSec > 0
                      ? `FFR ${hemo.ffrValue.toFixed(2)}`
                      : 'Adenosine'
                  : undefined
              }
              stateClass={
                complications.noReflow.active
                  ? 'text-warn'
                  : hemo.hyperemiaActiveSec > 0
                    ? hemo.ffrValue <= 0.8
                      ? 'text-danger'
                      : 'text-accent'
                    : 'text-ink-3'
              }
            />
          </button>

          {showDeferAction && !complications.vasospasm.active ? (
            <button
              type="button"
              onClick={onDeferPciOmt}
              title={`${CARDIAC_ACTION_META.defer.hint} (${CARDIAC_ACTION_META.defer.clinical})`}
              className={cx(
                'cv-btn',
                ACTION_TILE,
                metrics.deferredPciAppropriately ? 'cv-btn-on' : 'cv-btn-primary',
                isNext('defer') && 'cv-next'
              )}
            >
              <ActionFace
                label={metrics.deferredPciAppropriately ? 'Deferred ✓' : 'Defer to meds'}
                state={
                  !showBalloonStrip
                    ? metrics.deferredPciAppropriately
                      ? 'Safe OMT plan'
                      : 'FFR > 0.80 · No stent'
                    : undefined
                }
                stateClass={
                  metrics.deferredPciAppropriately ? 'text-accent' : 'text-on-accent/80'
                }
              />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onAdministerDrug('ntg')}
              title={`${CARDIAC_ACTION_META.nitro.hint} (${CARDIAC_ACTION_META.nitro.clinical})`}
              className={cx(
                'cv-btn',
                ACTION_TILE,
                complications.vasospasm.active
                  ? 'cv-btn-warn cv-alarm'
                  : complications.vasospasm.ntgActiveSec > 0
                    ? 'cv-btn-on'
                    : '',
                isNext('nitro') && 'cv-next'
              )}
            >
              <ActionFace
                label="IC Nitro"
                shortcut="N"
                state={
                  !showBalloonStrip
                    ? complications.vasospasm.active
                      ? 'Relax spasm!'
                      : complications.vasospasm.ntgDosesMcg > 0
                        ? `${complications.vasospasm.ntgDosesMcg} mcg given`
                        : '200 mcg'
                    : undefined
                }
                stateClass={
                  complications.vasospasm.active
                    ? 'text-warn'
                    : complications.vasospasm.ntgDosesMcg > 0
                      ? 'text-accent'
                      : 'text-ink-3'
                }
              />
            </button>
          )}
        </div>
      </div>
    </section>
  );
};
