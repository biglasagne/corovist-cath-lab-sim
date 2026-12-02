import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ChevronUp,
  Droplets,
  Film,
  Gauge,
  RotateCcw,
  RotateCw,
  Syringe,
} from 'lucide-react';
import type {
  CardiacCase,
  CardiacSimulationState,
  GuideSeatingStatus,
  PciDeviceId,
} from '../types/coronary';

export interface CathLabDeckProps {
  cardiacCase: CardiacCase;
  simState: CardiacSimulationState;
  cArmOpen: boolean;
  onToggleCArm: () => void;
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

const PCI_STACK: Array<{ id: PciDeviceId; key: string; label: string }> = [
  { id: 'guide', key: '1', label: '6F Guide' },
  { id: 'wire', key: '2', label: '0.014″ Wire' },
  { id: 'balloon', key: '3', label: 'Pre-Dil' },
  { id: 'stent', key: '4', label: 'DES Stent' },
  { id: 'nc_balloon', key: '5', label: 'NC Balloon' },
];

const SEATING_BADGE: Record<GuideSeatingStatus, { text: string; cls: string }> = {
  unengaged: { text: 'Aorta', cls: 'text-slate-400' },
  coaxial: { text: 'Coaxial', cls: 'text-[#8ee5be] font-semibold' },
  deep_seated: { text: 'Deep', cls: 'text-[#f5ce7a] font-semibold' },
  damped: { text: 'Damped', cls: 'text-[#f5ce7a] font-semibold' },
  ventricularized: { text: 'Vent.', cls: 'text-[#fca5a5] font-bold' },
  kicked_out: { text: 'Kick-out', cls: 'text-[#fca5a5] font-semibold' },
};

function shortSeg(name: string | undefined): string {
  if (!name) return 'Aorta';
  return name.length > 14 ? `${name.slice(0, 13)}…` : name;
}

export const CathLabDeck: React.FC<CathLabDeckProps> = ({
  cardiacCase,
  simState,
  cArmOpen,
  onToggleCArm,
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
  const activeId = coaxial.activeDevice;
  const activeDev = coaxial.devices[activeId];
  const wireActive = activeId === 'wire';
  const balloonOrStentActive =
    activeId === 'balloon' || activeId === 'stent' || activeId === 'nc_balloon';

  // Spring-return linear throttle (-1..+1)
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingTrackRef = useRef(false);
  const [throttle, setThrottle] = useState(0);

  // Rotary torque dial + tap-vs-hold A/D buttons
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

  const handleTorqueBtnDown = (dir: -1 | 1) => {
    if (torquePressRef.current?.timer != null) {
      window.clearTimeout(torquePressRef.current.timer);
    }
    const rec = {
      dir,
      downAt: performance.now(),
      timer: window.setTimeout(() => {
        if (torquePressRef.current === rec) {
          rec.holding = true;
          onSetTorqueSpeed(dir * 145);
        }
      }, 180),
      holding: false,
    };
    torquePressRef.current = rec;
  };

  const handleTorqueBtnUp = (dir: -1 | 1, commitTap: boolean) => {
    const rec = torquePressRef.current;
    torquePressRef.current = null;
    if (rec?.timer != null) window.clearTimeout(rec.timer);
    if (rec?.holding) {
      onSetTorqueSpeed(0);
    } else if (commitTap && rec && rec.dir === dir && performance.now() - rec.downAt < 180) {
      onRotateTorqueDelta(dir * 15);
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
      const v = Math.abs(clamped) < 0.08 ? 0 : clamped;
      setThrottle(v);
      onSetAdvanceSpeed(v * 24);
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

  const forceN = Math.max(0, Math.min(15, coaxial.hapticForceN));
  const forceHazard = activeDev.buckling || forceN >= 8.5;
  const forceColor = forceHazard ? '#cf4a4a' : forceN >= 4.5 ? '#d99b26' : '#5299d3';

  const torque = ((activeDev.torqueDeg % 360) + 360) % 360;
  const bif = coaxial.upcomingBifurcation;
  const validBif =
    !examMode && wireActive && bif !== null && bif.parentName !== bif.selectedBranchName;
  const goodBifAlign = validBif && bif.alignmentScore > 0.45;
  const seatBadge = SEATING_BADGE[coaxial.guideSeating.status];

  // Indeflator calculations
  const ind = coaxial.indeflator;
  const nomAtm = activeDev.nominalAtm ?? (activeId === 'balloon' ? 10 : 12);
  const rbpAtm = activeDev.rbpAtm ?? (activeId === 'nc_balloon' ? 20 : activeId === 'stent' ? 18 : 16);
  const highAtm = activeId === 'nc_balloon' ? 18 : 16;
  const atmPct = Math.max(0, Math.min(100, (ind.pressureAtm / 22) * 100));
  const overRbp = ind.pressureAtm > rbpAtm + 0.2;
  const showDeferPill =
    Boolean(cardiacCase.shouldDeferPci) &&
    (metrics.physiologyAssessed || hemo.pressureWireDistal) &&
    !lesion.stented;

  return (
    <section className="h-full grid grid-cols-[23fr_31fr_22fr_24fr] gap-1.5 select-none overflow-hidden">
      {/* ZONE 1 — PCI DEVICE STACK (1–5) */}
      <div className="hosp-zone p-1.5 flex flex-col gap-[2px] min-h-0 min-w-0 overflow-hidden">
        <div className="flex items-center justify-between px-0.5 pb-0.5 shrink-0">
          <span className="hosp-zone-label">PCI Stack</span>
          <span className="text-[9.5px] font-mono text-slate-600">1–5</span>
        </div>
        {PCI_STACK.map(({ id, key, label }) => {
          const dev = coaxial.devices[id];
          const isActive = activeId === id;
          const nodeSeg = cardiacCase.graph.nodes[dev.tipNodeId]?.segmentName;
          let rightText = dev.inserted ? shortSeg(nodeSeg) : 'Standby';
          let rightCls = 'text-slate-400';

          if (id === 'guide') {
            rightText = seatBadge.text;
            rightCls = seatBadge.cls;
          } else if (id === 'stent' && coaxial.deployedStent?.present) {
            rightText = `${Math.round(coaxial.deployedStent.expansionPct)}% Exp`;
            rightCls =
              coaxial.deployedStent.expansionPct >= 90
                ? 'text-[#8ee5be] font-semibold'
                : 'text-[#f5ce7a] font-semibold';
          } else if (
            (id === 'balloon' || id === 'stent' || id === 'nc_balloon') &&
            ind.connectedDevice === id &&
            ind.pressureAtm > 0.5
          ) {
            rightText = `${ind.pressureAtm.toFixed(0)} ATM`;
            rightCls = 'text-[#f5ce7a] font-semibold';
          }

          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectDevice(id)}
              title={`${dev.modelName} (${dev.outerDiameterMm.toFixed(2)} mm OD)`}
              className={`flex-1 min-h-0 px-1.5 rounded-[4px] border flex items-center gap-1.5 text-left transition-colors ${
                isActive
                  ? 'bg-[#163352] border-[#468ad4]'
                  : 'bg-[#151c27] border-[#253042] hover:bg-[#1d2736]'
              }`}
            >
              <span
                className={`w-[15px] h-[15px] rounded-[3px] text-[10px] font-mono font-bold flex items-center justify-center shrink-0 ${
                  isActive ? 'bg-[#5299d3] text-[#081018]' : 'bg-[#0b1017] text-slate-400'
                }`}
              >
                {key}
              </span>
              <span className="text-[11.5px] font-semibold text-slate-100 truncate">{label}</span>
              <span className={`ml-auto text-[10.5px] font-mono tabular-nums truncate max-w-[46%] text-right ${rightCls}`}>
                {rightText}
              </span>
            </button>
          );
        })}
      </div>

      {/* ZONE 2 — DRIVE & TORQUE */}
      <div className="hosp-zone p-1.5 flex flex-col gap-1 min-h-0 min-w-0 overflow-hidden">
        <div className="flex items-center justify-between gap-1 px-0.5 shrink-0 min-w-0">
          <span className="hosp-zone-label truncate">Drive &amp; Torque</span>
          <span className="px-1.5 py-[1px] rounded bg-[#14283d] border border-[#2a4d70] text-[9.5px] font-semibold text-[#93c5fd] leading-tight truncate max-w-[130px] xl:max-w-[145px]">
            {activeDev.modelName}
          </span>
        </div>

        <div className="flex-1 min-h-0 flex items-stretch gap-1.5 xl:gap-2 min-w-0">
          <div className="flex-1 min-w-0 flex flex-col justify-between gap-1">
            <div className="grid grid-cols-2 gap-1 min-w-0">
              <button
                type="button"
                onPointerDown={() => onSetAdvanceSpeed(-18)}
                onPointerUp={() => onSetAdvanceSpeed(0)}
                onPointerLeave={() => onSetAdvanceSpeed(0)}
                onPointerCancel={() => onSetAdvanceSpeed(0)}
                className="hosp-btn h-7 px-1 text-[11px] xl:text-[12px] min-w-0"
              >
                <ArrowDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">Retract</span>
                <span className="hidden lg:inline text-[9.5px] font-mono text-slate-500">S</span>
              </button>
              <button
                type="button"
                onPointerDown={() => onSetAdvanceSpeed(18)}
                onPointerUp={() => onSetAdvanceSpeed(0)}
                onPointerLeave={() => onSetAdvanceSpeed(0)}
                onPointerCancel={() => onSetAdvanceSpeed(0)}
                className="hosp-btn hosp-btn-active h-7 px-1 text-[11px] xl:text-[12px] min-w-0"
              >
                <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Advance</span>
                <span className="hidden lg:inline text-[9.5px] font-mono text-slate-300/80">W</span>
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onStepAdvanceMm(-2)}
                title="Fine retract (−2 mm)"
                className="hosp-btn h-6 w-6 text-[10px] font-mono shrink-0 px-0"
              >
                −2
              </button>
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
                title="Drag proportional catheter drive: left retracts, right advances"
                className="relative flex-1 h-6 rounded bg-[#090d13] border border-[#263142] cursor-ew-resize overflow-hidden touch-none"
              >
                <div className="absolute left-1/2 top-1 bottom-1 w-px bg-[#324156]" />
                <div className="absolute inset-0 flex items-center justify-between px-2 text-[9px] font-mono text-slate-600 pointer-events-none">
                  <span>PULL</span>
                  <span>PUSH</span>
                </div>
                <div
                  className="absolute top-[2px] bottom-[2px] w-6 -ml-3 rounded-[3px] bg-gradient-to-b from-[#b9c6d8] to-[#8396ae] border border-[#d5dfec] pointer-events-none"
                  style={{ left: `${50 + throttle * 42}%` }}
                />
              </div>
              <button
                type="button"
                onClick={() => onStepAdvanceMm(2)}
                title="Fine advance (+2 mm)"
                className="hosp-btn h-6 w-6 text-[10px] font-mono shrink-0 px-0"
              >
                +2
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between text-[10.5px] mb-0.5">
                <span
                  className={`shrink-0 whitespace-nowrap ${
                    forceHazard ? 'text-[#fca5a5] font-semibold' : 'text-slate-400'
                  }`}
                >
                  {forceHazard ? 'HIGH FORCE' : 'Tip force'}
                  <span className="font-mono tabular-nums text-slate-200 ml-1">
                    {forceN.toFixed(1)} N
                  </span>
                </span>
                <span className="truncate whitespace-nowrap min-w-0 ml-2 text-right text-slate-400">
                  {validBif ? (
                    <>
                      {bif.parentName} →{' '}
                      <b className={goodBifAlign ? 'text-[#8ee5be]' : 'text-slate-200'}>
                        {bif.selectedBranchName}
                      </b>
                    </>
                  ) : (
                    <>
                      Seat: <span className={seatBadge.cls}>{seatBadge.text}</span>
                    </>
                  )}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[#090d13] border border-[#253042] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-[width] duration-75 ${
                    forceHazard ? 'animate-alert-blink' : ''
                  }`}
                  style={{
                    width: `${Math.max(3, (forceN / 15) * 100)}%`,
                    backgroundColor: forceColor,
                  }}
                />
              </div>
            </div>
          </div>

          {/* Rotary 360° J-Tip Torque Dial */}
          <div
            className={`w-[74px] xl:w-[86px] shrink-0 flex flex-col items-center justify-between transition-opacity ${
              wireActive ? 'opacity-100' : 'opacity-60'
            }`}
          >
            <svg
              ref={dialRef}
              viewBox="0 0 100 100"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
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
              className="w-[58px] h-[58px] xl:w-[66px] xl:h-[66px] cursor-grab active:cursor-grabbing touch-none"
            >
              <title>
                {wireActive
                  ? 'Drag to steer 0.014″ wire J-tip (A / D)'
                  : 'Select 0.014″ Wire (2) to steer J-tip at bifurcations'}
              </title>
              <circle
                cx="50"
                cy="50"
                r="45"
                fill="#090d13"
                stroke={goodBifAlign ? '#2d936c' : wireActive ? '#5299d3' : '#324156'}
                strokeWidth={goodBifAlign || wireActive ? '2.4' : '1.8'}
              />
              {Array.from({ length: 12 }).map((_, i) => {
                const rad = (i * 30 * Math.PI) / 180;
                return (
                  <line
                    key={i}
                    x1={50 + Math.cos(rad) * 37}
                    y1={50 + Math.sin(rad) * 37}
                    x2={50 + Math.cos(rad) * 43}
                    y2={50 + Math.sin(rad) * 43}
                    stroke={i % 3 === 0 ? '#64748b' : '#2d3a4e'}
                    strokeWidth={i % 3 === 0 ? 2 : 1.2}
                  />
                );
              })}
              <g transform={`rotate(${torque} 50 50)`}>
                <circle cx="50" cy="50" r="25" fill="#171f2c" stroke="#36465d" strokeWidth="1.4" />
                <path
                  d="M 50 50 L 50 25 Q 50 16 58 16"
                  fill="none"
                  stroke={goodBifAlign ? '#4ec99a' : '#5299d3'}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                />
                <circle cx="58" cy="16" r="3" fill="#e2e8f0" />
              </g>
              <circle cx="50" cy="50" r="3.8" fill="#324156" />
              <text
                x="50"
                y="89"
                textAnchor="middle"
                fill={goodBifAlign ? '#8ee5be' : wireActive ? '#93c5fd' : '#64748b'}
                fontSize="8.5"
                fontWeight="700"
                fontFamily="ui-monospace, monospace"
              >
                J-TIP
              </text>
            </svg>

            <div className="flex items-center gap-0.5 w-full">
              <button
                type="button"
                onPointerDown={() => handleTorqueBtnDown(-1)}
                onPointerUp={() => handleTorqueBtnUp(-1, true)}
                onPointerLeave={() => handleTorqueBtnUp(-1, false)}
                onPointerCancel={() => handleTorqueBtnUp(-1, false)}
                title="Tap: −15° · Hold: spin CCW (A)"
                className="hosp-btn h-5 flex-1 text-[9.5px] font-mono px-0"
              >
                <RotateCcw className="w-2.5 h-2.5" />A
              </button>
              <span className="text-[10px] font-mono tabular-nums text-slate-300 w-7 text-center">
                {Math.round(torque)}°
              </span>
              <button
                type="button"
                onPointerDown={() => handleTorqueBtnDown(1)}
                onPointerUp={() => handleTorqueBtnUp(1, true)}
                onPointerLeave={() => handleTorqueBtnUp(1, false)}
                onPointerCancel={() => handleTorqueBtnUp(1, false)}
                title="Tap: +15° · Hold: spin CW (D)"
                className="hosp-btn h-5 flex-1 text-[9.5px] font-mono px-0"
              >
                D<RotateCw className="w-2.5 h-2.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ZONE 3 — X-RAY & CINE */}
      <div className="hosp-zone p-1.5 flex flex-col gap-1 min-h-0 min-w-0 overflow-hidden">
        <div className="flex items-center justify-between gap-1 px-0.5 shrink-0 min-w-0">
          <span className="hosp-zone-label truncate">X-Ray &amp; Cine</span>
          <span className="text-[9.5px] font-mono text-slate-500 uppercase shrink-0">
            {simState.fluoroMode === 'cine'
              ? '15f Cine'
              : simState.fluoroMode === 'roadmap'
                ? 'DCR'
                : '7.5f Fluoro'}
          </span>
        </div>
        <div className="flex-1 min-h-0 grid grid-cols-2 grid-rows-[1fr_1fr_24px] gap-1 min-w-0">
          <button
            type="button"
            onPointerDown={() => onPedalChange(true)}
            onPointerUp={() => onPedalChange(false)}
            onPointerLeave={() => onPedalChange(false)}
            onPointerCancel={() => onPedalChange(false)}
            title="Hold for 7.5 fps low-dose fluoroscopy (Space)"
            className={`hosp-btn min-w-0 px-1 text-[10.5px] xl:text-[11.5px] ${
              simState.fluoroPedalDown ? 'hosp-btn-xray animate-alert-blink' : ''
            }`}
          >
            <span className="truncate">Fluoro 7.5f</span>
            <span className="hidden xl:inline text-[9.5px] font-mono opacity-60">Space</span>
          </button>

          <button
            type="button"
            onPointerDown={() => onSetInjecting(true)}
            onPointerUp={() => onSetInjecting(false)}
            onPointerLeave={() => onSetInjecting(false)}
            onPointerCancel={() => onSetInjecting(false)}
            title="Hold to hand-inject iodinated contrast (C)"
            className={`hosp-btn min-w-0 px-1 text-[10.5px] xl:text-[11.5px] ${contrast.injecting ? 'hosp-btn-active' : ''}`}
          >
            <Droplets className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Inject</span>
            <span className="hidden lg:inline text-[9.5px] font-mono opacity-60">C</span>
          </button>

          <button
            type="button"
            onClick={onTriggerCine}
            title="Acquire 15 fps diagnostic coronary cine loop with contrast (X)"
            className={`hosp-btn min-w-0 px-1 text-[10.5px] xl:text-[11.5px] ${
              contrast.cineActive || simState.fluoroMode === 'cine' ? 'hosp-btn-active' : ''
            }`}
          >
            <Film className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Cine 15f</span>
            <span className="hidden lg:inline text-[9.5px] font-mono opacity-60">X</span>
          </button>

          <button
            type="button"
            onClick={onToggleRoadmap}
            title="Toggle ECG-gated Dynamic Coronary Roadmap (R)"
            className={`hosp-btn min-w-0 px-1 text-[10.5px] xl:text-[11.5px] ${
              simState.fluoroMode === 'roadmap' ? 'hosp-btn-active' : ''
            }`}
          >
            <span className="truncate">Roadmap</span>
            <span className="hidden lg:inline text-[9.5px] font-mono opacity-60">R</span>
          </button>

          <button
            type="button"
            onClick={onToggleCArm}
            className={`hosp-btn col-span-2 min-w-0 px-1 text-[10.5px] xl:text-[11px] ${cArmOpen ? 'hosp-btn-active' : ''}`}
          >
            <span className="truncate">C-Arm &amp; Views</span>
            <ChevronUp className={`w-3.5 h-3.5 shrink-0 transition-transform ${cArmOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {/* ZONE 4 — INDEFLATOR & DRUGS (Strict Progressive Disclosure!) */}
      <div className="hosp-zone p-1.5 flex flex-col gap-1 min-h-0 min-w-0 overflow-hidden">
        {balloonOrStentActive ? (
          <>
            <div className="flex items-center justify-between px-0.5 shrink-0">
              <span className="hosp-zone-label flex items-center gap-1">
                <Gauge className="w-3 h-3 text-slate-400" />
                Indeflator
              </span>
              <span className="text-[9.5px] font-mono text-slate-400 tabular-nums">
                Nom {nomAtm} · RBP {rbpAtm}
              </span>
            </div>

            <div className="flex-1 min-h-0 flex flex-col justify-between gap-1">
              {/* Live ATM & Diameter readout */}
              <div className="rounded bg-[#090d13] border border-[#243041] px-2 py-1 flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-1 font-mono tabular-nums leading-none min-w-0">
                  <div className="flex items-baseline gap-0.5 shrink-0">
                    <span
                      className={`text-[15px] xl:text-[17px] font-bold ${
                        overRbp
                          ? 'text-[#fca5a5]'
                          : ind.pressureAtm > 0.5
                            ? 'text-[#f5ce7a]'
                            : 'text-slate-200'
                      }`}
                    >
                      {ind.pressureAtm.toFixed(1)}
                    </span>
                    <span className="text-[9.5px] text-slate-500">ATM</span>
                  </div>
                  <div className="text-[10px] xl:text-[10.5px] text-slate-300 truncate">
                    {ind.inflatedDiameterMm > 0.4
                      ? `${ind.inflatedDiameterMm.toFixed(2)} mm`
                      : `${(activeDev.nominalDiameterMm ?? 3.0).toFixed(2)} mm`}
                  </div>
                  <div className="text-[9.5px] xl:text-[10px] font-semibold shrink-0">
                    {overRbp ? (
                      <span className="text-[#fca5a5] animate-alert-blink">RBP!</span>
                    ) : ind.dogBoning > 0.28 ? (
                      <span className="text-[#f5ce7a]">Dog-bone!</span>
                    ) : lesion.calciumFractured && activeId === 'nc_balloon' ? (
                      <span className="text-[#8ee5be]">Fractured ✓</span>
                    ) : ind.pressureAtm > 0.5 ? (
                      <span className="text-[#f5ce7a]">{Math.round(ind.inflationDurationSec)}s</span>
                    ) : (
                      <span className="text-slate-500">Deflated</span>
                    )}
                  </div>
                </div>

                {/* 0..22 ATM Bar with Nom & RBP ticks */}
                <div className="relative h-2 rounded-full bg-[#111722] border border-[#243041] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-[width] duration-75"
                    style={{
                      width: `${atmPct}%`,
                      backgroundColor: overRbp
                        ? '#cf4a4a'
                        : ind.pressureAtm >= nomAtm
                          ? '#d99b26'
                          : '#3882d6',
                    }}
                  />
                  <div
                    title={`Nominal ${nomAtm} ATM`}
                    className="absolute top-0 bottom-0 w-px bg-[#8ee5be]/80"
                    style={{ left: `${(nomAtm / 22) * 100}%` }}
                  />
                  <div
                    title={`Rated Burst Pressure ${rbpAtm} ATM`}
                    className="absolute top-0 bottom-0 w-px bg-[#ef4444]/80"
                    style={{ left: `${(rbpAtm / 22) * 100}%` }}
                  />
                </div>
              </div>

              {/* Quick Indeflator Presets + Fine Step */}
              <div className="grid grid-cols-5 gap-1">
                <button
                  type="button"
                  onClick={() => onSetIndeflatorAtm(0)}
                  title="Quick-release deflate to 0 ATM"
                  className={`hosp-btn h-7 px-0 text-[11px] font-mono ${
                    ind.pressureAtm > 0.5 ? 'hosp-btn-danger' : ''
                  }`}
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={() => onSetIndeflatorAtm(nomAtm)}
                  title={`Inflate to nominal pressure (${nomAtm} ATM)`}
                  className={`hosp-btn h-7 px-0 text-[11px] ${
                    Math.abs(ind.targetAtm - nomAtm) < 0.5 && ind.targetAtm > 0
                      ? 'hosp-btn-xray'
                      : ''
                  }`}
                >
                  Nom
                </button>
                <button
                  type="button"
                  onClick={() => onSetIndeflatorAtm(highAtm)}
                  title={`High-pressure inflation (${highAtm} ATM)`}
                  className={`hosp-btn h-7 px-0 text-[11px] ${
                    Math.abs(ind.targetAtm - highAtm) < 0.5 ? 'hosp-btn-xray' : ''
                  }`}
                >
                  High
                </button>
                <button
                  type="button"
                  onClick={() => onStepIndeflatorAtm(-2)}
                  title="Decrease pressure −2 ATM ([)"
                  className="hosp-btn h-7 px-0 text-[12px] font-mono"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => onStepIndeflatorAtm(2)}
                  title="Increase pressure +2 ATM (])"
                  className="hosp-btn h-7 px-0 text-[12px] font-mono"
                >
                  +
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between px-0.5 shrink-0">
              <span className="hosp-zone-label">Physiology &amp; Drugs</span>
              <span className="text-[9.5px] font-mono text-slate-600">E · F · N</span>
            </div>
            <div className="flex-1 min-h-0 flex flex-col gap-1">
              <button
                type="button"
                onClick={onEqualizeWire}
                title="Equalize Pd/Pa pressure wire at ostium & measure resting iFR (E)"
                className={`hosp-btn flex-1 min-h-0 min-w-0 px-1.5 xl:px-2 justify-between text-[10.5px] xl:text-[11.5px] ${
                  hemo.wireEqualized ? 'hosp-btn-active' : ''
                }`}
              >
                <span className="flex items-center gap-1 min-w-0 truncate">
                  <Activity className="w-3.5 h-3.5 text-[#8cc0ea] shrink-0" />
                  <span className="truncate">Equalize / iFR</span>
                  <span className="hidden lg:inline text-[9.5px] font-mono opacity-60 shrink-0">E</span>
                </span>
                <span className="text-[10px] xl:text-[10.5px] font-mono tabular-nums text-slate-300 shrink-0">
                  {hemo.pressureWireDistal
                    ? `iFR ${hemo.ifrValue.toFixed(2)}`
                    : hemo.wireEqualized
                      ? 'EQ ✓'
                      : 'Ready'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onAdministerDrug('adenosine')}
                title="Administer intracoronary Adenosine for hyperemic FFR or No-Reflow rescue (F)"
                className={`hosp-btn flex-1 min-h-0 min-w-0 px-1.5 xl:px-2 justify-between text-[10.5px] xl:text-[11.5px] ${
                  hemo.hyperemiaActiveSec > 0
                    ? 'hosp-btn-active'
                    : complications.noReflow.active
                      ? 'hosp-btn-xray animate-alert-blink'
                      : ''
                }`}
              >
                <span className="flex items-center gap-1 min-w-0 truncate">
                  <Syringe className="w-3.5 h-3.5 text-[#93c5fd] shrink-0" />
                  <span className="truncate">IC Adenosine</span>
                  <span className="hidden lg:inline text-[9.5px] font-mono opacity-60 shrink-0">F</span>
                </span>
                <span className="text-[10px] xl:text-[10.5px] font-mono tabular-nums text-slate-300 shrink-0">
                  {hemo.hyperemiaActiveSec > 0
                    ? `FFR ${hemo.ffrValue.toFixed(2)}`
                    : complications.noReflow.active
                      ? 'Rescue!'
                      : 'FFR'}
                </span>
              </button>

              <div className="flex-1 min-h-0 flex items-stretch gap-1 min-w-0">
                <button
                  type="button"
                  onClick={() => onAdministerDrug('ntg')}
                  title="Administer intracoronary Nitroglycerin 200 µg for vasospasm (N)"
                  className={`hosp-btn flex-1 min-w-0 px-1.5 xl:px-2 justify-between text-[10.5px] xl:text-[11.5px] ${
                    complications.vasospasm.active
                      ? 'hosp-btn-xray animate-alert-blink'
                      : complications.vasospasm.ntgActiveSec > 0
                        ? 'hosp-btn-ok'
                        : ''
                  }`}
                >
                  <span className="truncate">
                    IC Nitro <span className="hidden lg:inline text-[9.5px] font-mono opacity-60">N</span>
                  </span>
                  <span className="text-[10px] xl:text-[10.5px] font-mono text-slate-300 shrink-0">
                    {complications.vasospasm.active
                      ? 'Spasm!'
                      : complications.vasospasm.ntgDosesMcg > 0
                        ? `${complications.vasospasm.ntgDosesMcg}µg`
                        : '200µg'}
                  </span>
                </button>

                {showDeferPill && (
                  <button
                    type="button"
                    onClick={onDeferPciOmt}
                    title="FFR > 0.80 / iFR > 0.89 — defer stenting and manage with Optimal Medical Therapy (OMT)"
                    className={`hosp-btn shrink-0 px-2 text-[10.5px] font-semibold whitespace-nowrap ${
                      metrics.deferredPciAppropriately ? 'hosp-btn-ok' : 'hosp-btn-primary'
                    }`}
                  >
                    {metrics.deferredPciAppropriately ? 'OMT ✓' : 'Defer OMT'}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
};
