import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Film, MapPin, RotateCcw } from 'lucide-react';
import {
  AnatomicalCalloutPin,
  CardiacCArmAngles,
  CardiacCase,
  CardiacSimulationState,
  LesionClinicalAnnotation,
} from '../types/coronary';
import {
  createCardiacCamera,
  getCardiacOrientationLabels,
} from '../engine/thoracicProjection';
import { renderThoracicFluoroFrame } from '../engine/webglThoracicEngine';
import { ensureRealThoraxCtLoaded } from '../engine/realThoraxCtVolume';
import { PCI_DEVICE_META } from '../data/cardiacGlossary';

export interface CardiacFluoroViewportProps {
  cardiacCase: CardiacCase;
  simState: CardiacSimulationState;
  onChangeCArm: (next: CardiacCArmAngles) => void;
  /** Optional callback invoked at ~15 fps during active cine runs for loop replay / debrief capture */
  onCaptureCineFrame?: (dataUrl: string) => void;
  /** Optional saved cine frame URL when scrubbing a recorded 15 fps loop */
  replayFrameUrl?: string | null;
  replayLabel?: string;
  onExitReplay?: () => void;
  calloutPins?: AnatomicalCalloutPin[];
  lesionAnnotation?: LesionClinicalAnnotation;
  showCalloutPins?: boolean;
  /** When false (default), shows a calm trainee-friendly HUD; when true, shows full kV/mA/Cu/PSD/DAP physics telemetry */
  detailedHud?: boolean;
  className?: string;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export const CardiacFluoroViewport: React.FC<CardiacFluoroViewportProps> = ({
  cardiacCase,
  simState,
  onChangeCArm,
  onCaptureCineFrame,
  replayFrameUrl = null,
  replayLabel,
  onExitReplay,
  calloutPins,
  lesionAnnotation,
  showCalloutPins,
  detailedHud = false,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  // Defaults OFF so native monochrome cardiac cine stays pristine; user clicks Pins pill to inspect!
  const [pinsVisible, setPinsVisible] = useState(Boolean(showCalloutPins));

  useEffect(() => {
    if (showCalloutPins !== undefined) {
      setPinsVisible(showCalloutPins);
    }
  }, [showCalloutPins]);

  const effectivePins = calloutPins ?? cardiacCase.calloutPins ?? [];
  const effectiveAnnotation = lesionAnnotation ?? cardiacCase.lesionAnnotation;
  const effectivePinsOn = !simState.examMode && pinsVisible;

  const simRef = useRef(simState);
  const caseRef = useRef(cardiacCase);
  const onChangeCArmRef = useRef(onChangeCArm);
  const onCaptureRef = useRef(onCaptureCineFrame);
  const replayUrlRef = useRef(replayFrameUrl);
  const pinsOnRef = useRef(effectivePinsOn);
  const pinsListRef = useRef(effectivePins);
  const annotationRef = useRef(effectiveAnnotation);

  simRef.current = simState;
  caseRef.current = cardiacCase;
  onChangeCArmRef.current = onChangeCArm;
  onCaptureRef.current = onCaptureCineFrame;
  replayUrlRef.current = replayFrameUrl;
  pinsOnRef.current = effectivePinsOn;
  pinsListRef.current = effectivePins;
  annotationRef.current = effectiveAnnotation;

  const [tubeTelemetry, setTubeTelemetry] = useState<{
    kVp: number;
    mA: number;
    gpu: boolean;
    realCt: boolean;
  }>({
    kVp: 78,
    mA: 110,
    gpu: false,
    realCt: false,
  });
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 640, h: 480 });
  const realCtBumpRef = useRef(0);

  // Pointer drag state for direct C-arm angulation & table panning
  const dragRef = useRef<{
    mode: 'none' | 'angle' | 'pan';
    startX: number;
    startY: number;
    startAngles: CardiacCArmAngles;
  }>({
    mode: 'none',
    startX: 0,
    startY: 0,
    startAngles: simState.cArm,
  });

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let cssW = Math.max(200, container.clientWidth);
    let cssH = Math.max(180, container.clientHeight);
    let dpr = Math.min(2, window.devicePixelRatio || 1);

    const resize = () => {
      cssW = Math.max(200, container.clientWidth);
      cssH = Math.max(180, container.clientHeight);
      dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      setViewportSize((prev) =>
        Math.abs(prev.w - cssW) > 2 || Math.abs(prev.h - cssH) > 2 ? { w: cssW, h: cssH } : prev
      );
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let rafId = 0;
    let lastCaptureMs = 0;
    let lastTelemetryMs = 0;
    let hasRenderedOnce = false;
    let lastLihKey = '';
    let wasReplaying = false;

    // Immediately redraw even if frozen on LIH the instant the real 3D thorax CT finishes loading!
    const unsubRealCt = ensureRealThoraxCtLoaded(() => {
      realCtBumpRef.current += 1;
      lastLihKey = '';
    });

    const buildLihKey = (curCase: CardiacCase, curSim: CardiacSimulationState): string => {
      const a = curSim.cArm;
      const d = curSim.coaxial.devices;
      const ind = curSim.coaxial.indeflator;
      const st = curSim.coaxial.deployedStent;
      const perf = curSim.complications.perforation;
      return [
        curCase.id,
        realCtBumpRef.current,
        cssW,
        cssH,
        dpr.toFixed(2),
        a.laoRaoDeg.toFixed(1),
        a.cranCaudDeg.toFixed(1),
        a.fovCm.toFixed(1),
        a.panX.toFixed(1),
        a.panY.toFixed(1),
        a.collimationX.toFixed(2),
        a.collimationY.toFixed(2),
        curSim.fluoroMode,
        curSim.auxPanelMode,
        curSim.imagingPullbackFrac.toFixed(2),
        curSim.examMode ? 1 : 0,
        curSim.contrast.roadmapCaptured ? 1 : 0,
        curSim.coaxial.activeDevice,
        `${d.guide.inserted ? 1 : 0}:${d.guide.insertionMm.toFixed(1)}`,
        `${d.wire.inserted ? 1 : 0}:${d.wire.insertionMm.toFixed(1)}:${(d.wire.distalTorqueDeg ?? d.wire.torqueDeg).toFixed(0)}`,
        `${d.balloon.inserted ? 1 : 0}:${d.balloon.insertionMm.toFixed(1)}`,
        `${d.stent.inserted ? 1 : 0}:${d.stent.insertionMm.toFixed(1)}`,
        `${d.nc_balloon.inserted ? 1 : 0}:${d.nc_balloon.insertionMm.toFixed(1)}`,
        `${ind.connectedDevice ?? 'none'}:${ind.pressureAtm.toFixed(1)}:${ind.dogBoning.toFixed(2)}`,
        st?.present ? `${Math.round(st.expansionPct)}:${st.calciumFractured ? 1 : 0}` : '0',
        Math.round(curSim.lesion.percentDiameterStenosis),
        curSim.complications.vasospasm.active ? Math.round(curSim.complications.vasospasm.severity * 20) : 0,
        perf.active ? `${perf.sealed ? 1 : 0}:${Math.round(perf.extravasationMl * 4)}` : '0',
        pinsOnRef.current ? 1 : 0,
      ].join('|');
    };

    const tick = (nowMs: number) => {
      rafId = window.requestAnimationFrame(tick);
      if (replayUrlRef.current) {
        wasReplaying = true;
        return;
      }
      if (wasReplaying) {
        wasReplaying = false;
        lastLihKey = '';
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const curSim = simRef.current;
      const curCase = caseRef.current;
      const isLiveBeam =
        curSim.fluoroPedalDown || curSim.contrast.cineActive || curSim.contrast.injecting;

      // Authentic Hospital Last Image Hold (LIH): freeze exact frame when X-ray beam is off
      // and C-arm / mode / devices haven't changed — zero idle GPU raymarch overhead!
      const lihKey = buildLihKey(curCase, curSim);
      if (hasRenderedOnce && !isLiveBeam && lihKey === lastLihKey) {
        return;
      }
      lastLihKey = lihKey;
      hasRenderedOnce = true;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const res = renderThoracicFluoroFrame(ctx, cssW, cssH, curCase, curSim, {
        showPins: pinsOnRef.current,
        calloutPins: pinsListRef.current,
        lesionAnnotation: annotationRef.current,
      });
      ctx.restore();

      if (nowMs - lastTelemetryMs > 180 || res.realCtActive) {
        if (nowMs - lastTelemetryMs > 180) lastTelemetryMs = nowMs;
        setTubeTelemetry((prev) =>
          Math.abs(prev.kVp - res.kVp) >= 1 ||
          Math.abs(prev.mA - res.mA) >= 4 ||
          prev.gpu !== res.gpuActive ||
          prev.realCt !== res.realCtActive
            ? { kVp: res.kVp, mA: res.mA, gpu: res.gpuActive, realCt: res.realCtActive }
            : prev
        );
      }

      // Throttled 15 fps cine ring-buffer capture when Cine Run is active
      const captureFn = onCaptureRef.current;
      const isCineRunning = curSim.fluoroMode === 'cine' || curSim.contrast.cineActive;
      if (captureFn && isCineRunning && nowMs - lastCaptureMs >= 66) {
        lastCaptureMs = nowMs;
        try {
          if (!captureCanvasRef.current) {
            captureCanvasRef.current = document.createElement('canvas');
          }
          const cap = captureCanvasRef.current;
          const capW = Math.min(540, Math.round(cssW));
          const capH = Math.max(120, Math.round((capW / Math.max(1, cssW)) * cssH));
          if (cap.width !== capW || cap.height !== capH) {
            cap.width = capW;
            cap.height = capH;
          }
          const cctx = cap.getContext('2d');
          if (cctx) {
            cctx.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, capW, capH);
            captureFn(cap.toDataURL('image/jpeg', 0.78));
          }
        } catch {
          // Ignore canvas readback error if browser restricts toDataURL
        }
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      unsubRealCt();
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  // Direct C-Arm drag / Shift-pan / Wheel FOV zoom / Double-click reset pan
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (replayFrameUrl) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const isPan = e.shiftKey || e.button === 2;
    dragRef.current = {
      mode: isPan ? 'pan' : 'angle',
      startX: e.clientX,
      startY: e.clientY,
      startAngles: { ...simRef.current.cArm },
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (d.mode === 'none') return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (d.mode === 'angle') {
      const nextLao = clamp(Math.round(d.startAngles.laoRaoDeg + dx * 0.35), -60, 60);
      const nextCran = clamp(Math.round(d.startAngles.cranCaudDeg - dy * 0.3), -40, 45);
      onChangeCArmRef.current({
        ...d.startAngles,
        laoRaoDeg: nextLao,
        cranCaudDeg: nextCran,
        viewName: undefined,
      });
    } else {
      const cam = createCardiacCamera(d.startAngles, viewportSize.w, viewportSize.h);
      const mmPerPx = 1 / Math.max(0.25, cam.pxPerMmAtIso);
      onChangeCArmRef.current({
        ...d.startAngles,
        panX: clamp(d.startAngles.panX + dx * mmPerPx, -65, 65),
        panY: clamp(d.startAngles.panY - dy * mmPerPx, -65, 65),
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current.mode !== 'none') {
      dragRef.current.mode = 'none';
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer wasn't captured
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (replayFrameUrl) return;
    e.preventDefault();
    const cur = simRef.current.cArm;
    const delta = e.deltaY > 0 ? 1.5 : -1.5;
    onChangeCArmRef.current({
      ...cur,
      fovCm: clamp(Math.round((cur.fovCm + delta) * 2) / 2, 12, 25),
    });
  };

  const handleDoubleClick = () => {
    if (replayFrameUrl) return;
    const cur = simRef.current.cArm;
    if (Math.abs(cur.panX) > 0.2 || Math.abs(cur.panY) > 0.2) {
      onChangeCArmRef.current({ ...cur, panX: 0, panY: 0 });
    }
  };

  const orient = useMemo(() => getCardiacOrientationLabels(simState.cArm), [simState.cArm]);
  const scaleBarPx = useMemo(() => {
    const cam = createCardiacCamera(simState.cArm, viewportSize.w, viewportSize.h);
    return clamp(Math.round(10 * cam.pxPerMmAtIso), 18, 96);
  }, [simState.cArm, viewportSize.w, viewportSize.h]);

  const isCine = simState.fluoroMode === 'cine' || simState.contrast.cineActive;
  const isRoadmap = simState.fluoroMode === 'roadmap';
  const liveXray = simState.fluoroPedalDown || simState.contrast.injecting || isCine;

  // Live auto-clearing monitor safety alert (strictly reflects active clinical hazards)
  const activeAlert = useMemo((): { level: 'critical' | 'warning'; text: string } | null => {
    const comp = simState.complications;
    if (comp.perforation.active && !comp.perforation.sealed) {
      return {
        level: 'critical',
        text: `ELLIS III PERFORATION (${comp.perforation.segmentName}) — Inflate Balloon 5 ATM for Tamponade`,
      };
    }
    if (simState.coaxial.indeflator.ruptured) {
      return {
        level: 'critical',
        text: 'BALLOON RUPTURE (> RBP) — Deflate to 0 ATM & Withdraw Immediately',
      };
    }
    if (simState.hemo.pressureStatus === 'ventricularized') {
      return {
        level: 'critical',
        text: 'OSTIAL VENTRICULARIZATION — Retract 6F Guide 2–3 mm Immediately Before Injecting',
      };
    }
    if (simState.hemo.pressureStatus === 'damped') {
      return {
        level: 'warning',
        text: 'OSTIAL PRESSURE DAMPING — Pull Guide Slightly Back to Coaxial Seating',
      };
    }
    if (comp.noReflow.active) {
      return {
        level: 'critical',
        text: 'ACUTE NO-REFLOW (TIMI 1) — Administer IC Adenosine (F) to Restore Microcirculation',
      };
    }
    if (comp.vasospasm.active) {
      return {
        level: 'warning',
        text: `CORONARY VASOSPASM (${comp.vasospasm.segmentName}) — Give IC Nitroglycerin (N)`,
      };
    }
    if (comp.ischemia.active) {
      return {
        level: 'warning',
        text: `PROLONGED BALLOON ISCHEMIA (${Math.round(comp.ischemia.balloonIschemiaSec)}s) — Deflate Indeflator to 0 ATM`,
      };
    }
    if (simState.coaxial.guideSeating.status === 'kicked_out') {
      return {
        level: 'warning',
        text: 'GUIDE CATHETER DISENGAGED — Select Guide (1) & Advance Coaxially into Ostium',
      };
    }
    return null;
  }, [
    simState.complications,
    simState.coaxial.indeflator.ruptured,
    simState.coaxial.guideSeating.status,
    simState.hemo.pressureStatus,
  ]);

  const activeDevMeta = PCI_DEVICE_META[simState.coaxial.activeDevice];
  const calmModeLabel = replayFrameUrl
    ? replayLabel || 'REPLAY'
    : isCine
    ? '15 FPS CINE'
    : isRoadmap
    ? 'ROADMAP'
    : 'LIVE X-RAY';
  const detailedModeLabel = isCine
    ? '15 f/s CINE'
    : isRoadmap
    ? 'DCR ROADMAP'
    : '7.5 f/s FLUORO';
  const hasPinsAvailable =
    !simState.examMode && !replayFrameUrl && (effectivePins.length > 0 || Boolean(effectiveAnnotation?.qca));
  const formattedAngleTag = orient.angleTag.replace(/\s+(CRAN|CAUD)/, ' · $1');
  const hudPillBackdrop = 'bg-[#060d18]/80 backdrop-blur-[2px] border border-white/20';

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
      onDoubleClick={handleDoubleClick}
      onContextMenu={(e) => e.preventDefault()}
      className={`cv-well w-full h-full min-h-[220px] border border-line/80 shadow-sm select-none cursor-grab active:cursor-grabbing ${className}`}
    >
      {/* Primary Live Cardiac Cine Canvas */}
      <canvas
        ref={canvasRef}
        className={`block w-full h-full ${replayFrameUrl ? 'hidden' : ''}`}
      />

      {/* Saved 15 fps Cine Loop Replay Frame */}
      {replayFrameUrl && (
        <img
          src={replayFrameUrl}
          alt="Cine Loop Frame"
          className="block w-full h-full object-contain bg-well"
          draggable={false}
        />
      )}

      {/* Top-Left HUD (Calm Default vs Detailed Technical Telemetry) */}
      <div className="pointer-events-none absolute top-2.5 left-3 max-w-[calc(100%-190px)] flex flex-col gap-1 z-10">
        <div className="flex items-center gap-1.5 flex-wrap">
          {replayFrameUrl ? (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-control)] bg-[#060d18]/80 backdrop-blur-[2px] border border-info/60 cv-hud text-white">
              <Film className="w-3 h-3 text-info shrink-0" />
              <span>{calmModeLabel}</span>
            </span>
          ) : (
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-control)] bg-[#060d18]/80 backdrop-blur-[2px] border cv-hud ${
                liveXray
                  ? 'border-warn/80 text-warn'
                  : isRoadmap
                  ? 'border-info/60 text-info'
                  : 'border-white/20 text-white'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  liveXray ? 'bg-warn' : 'bg-[#cbd5e1]'
                }`}
              />
              <span>{detailedHud ? detailedModeLabel : calmModeLabel}</span>
              {detailedHud && !liveXray && (
                <span className="text-[#cfd8e3] font-normal ml-0.5">LIH</span>
              )}
            </span>
          )}

          {!detailedHud && !replayFrameUrl && activeDevMeta && (
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-control)] ${hudPillBackdrop} cv-hud text-[#e2e8f0]`}
            >
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: activeDevMeta.color }}
              />
              <span>{activeDevMeta.name}</span>
            </span>
          )}

          {detailedHud && tubeTelemetry.realCt && !simState.examMode && !replayFrameUrl && (
            <span className="inline-flex items-center h-[21px] px-2 rounded-[var(--radius-control)] text-[10px] font-mono font-semibold tracking-wider bg-[#060d18]/80 backdrop-blur-[2px] border border-info/50 text-info">
              REAL CT
            </span>
          )}

          {detailedHud && simState.kinematics.breathHoldActive && !replayFrameUrl && (
            <span className="inline-flex items-center h-[21px] px-2 rounded-[var(--radius-control)] text-[10px] font-mono font-semibold tracking-wider bg-[#060d18]/80 backdrop-blur-[2px] border border-white/20 text-info">
              BREATH-HOLD
            </span>
          )}

          {simState.examMode && (
            <span className="inline-flex items-center h-[21px] px-2 rounded-[var(--radius-control)] text-[10px] font-mono font-semibold tracking-wider bg-[#060d18]/80 backdrop-blur-[2px] border border-white/20 text-[#e2e8f0]">
              EXAM
            </span>
          )}

          {detailedHud && hasPinsAvailable && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => setPinsVisible((v) => !v)}
              title={
                pinsVisible
                  ? 'Hide landing zone brackets & anatomical pins on X-ray'
                  : 'Show landing zone brackets & anatomical pins on X-ray'
              }
              className={`pointer-events-auto cv-btn cv-btn-sm h-[22px] px-2 text-[10.5px] font-mono ${
                pinsVisible
                  ? 'cv-btn-on'
                  : 'bg-[#060d18]/80 backdrop-blur-[2px] border border-white/20 text-[#e2e8f0] hover:text-white hover:bg-black/90'
              }`}
            >
              <MapPin className="w-2.5 h-2.5" />
              Pins
            </button>
          )}
        </div>

        {detailedHud && (
          <div
            className={`max-w-full truncate self-start ${hudPillBackdrop} px-2 py-0.5 rounded-[var(--radius-control)] cv-hud text-[10px] normal-case tracking-normal text-[#e2e8f0]`}
          >
            {simState.examMode ? (
              <>
                {cardiacCase.patientAge}
                {cardiacCase.patientSex} · {cardiacCase.recommendedGuide}
              </>
            ) : cardiacCase.patientProfile?.caseCode || effectiveAnnotation?.scctLabel ? (
              <>
                {cardiacCase.patientProfile?.caseCode ?? cardiacCase.shortTitle}
                {effectiveAnnotation?.scctLabel ? ` · ${effectiveAnnotation.scctLabel}` : ''}
                {cardiacCase.provenance?.repositoryLabel
                  ? ` · ${cardiacCase.provenance.repositoryLabel}`
                  : ''}
              </>
            ) : (
              <>
                {cardiacCase.shortTitle} · {cardiacCase.patientAge}
                {cardiacCase.patientSex} · {cardiacCase.recommendedGuide}
              </>
            )}
          </div>
        )}
      </div>

      {/* Top-Right C-Arm Angulation & Beam Status Readout */}
      <div
        className={`pointer-events-none absolute top-2.5 right-3 text-right z-10 ${hudPillBackdrop} px-2.5 py-1 rounded-[var(--radius-control)]`}
      >
        <div className="cv-hud text-white tabular-nums leading-tight">
          {formattedAngleTag}
        </div>
        {detailedHud ? (
          <>
            <div className="cv-hud text-[#d2dae4] text-[10px] leading-tight mt-0.5">
              {orient.shortViewName}
            </div>
            <div className="cv-hud text-[#cbd5e1] text-[10px] tabular-nums leading-tight mt-0.5">
              FOV {simState.cArm.fovCm.toFixed(0)} cm
              {Math.abs(simState.cArm.panX) > 1 || Math.abs(simState.cArm.panY) > 1 ? ' · PAN' : ''}
            </div>
          </>
        ) : (
          <div className="cv-hud text-[10px] leading-tight mt-0.5 flex items-center justify-end gap-1.5">
            {liveXray ? (
              <span className="inline-flex items-center gap-1 text-warn">
                <span className="w-1.5 h-1.5 rounded-full bg-warn" />
                X-RAY ON
              </span>
            ) : (
              <span className="text-[#d2dae4]">PAUSED (LIH)</span>
            )}
            {simState.kinematics.breathHoldActive && !replayFrameUrl && (
              <span className="text-info">· BREATH-HOLD</span>
            )}
          </div>
        )}
      </div>

      {/* Return to Live CTA during Cine Replay */}
      {replayFrameUrl && onExitReplay && (
        <div className="absolute top-2.5 left-1/2 -translate-x-1/2 z-20">
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onExitReplay}
            className="cv-btn cv-btn-sm cv-btn-on shadow-md"
          >
            <RotateCcw className="w-3 h-3" />
            Return to live X-ray
          </button>
        </div>
      )}

      {/* Non-Truncating Auto-Clearing Safety Alert Banner */}
      {activeAlert && !replayFrameUrl && (
        <div className="pointer-events-none absolute top-14 left-1/2 -translate-x-1/2 z-20 max-w-[92%]">
          <div
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[var(--radius-control)] border font-mono text-[11px] font-semibold leading-snug text-center shadow-lg ${
              activeAlert.level === 'critical'
                ? 'bg-[#331418]/95 border-danger text-[#fecaca] cv-alarm'
                : 'bg-[#2b210e]/95 border-warn text-[#fde68a]'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{activeAlert.text}</span>
          </div>
        </div>
      )}

      {/* Subtle Anatomical Edge Orientation Letters */}
      <div className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 cv-hud text-[10px] opacity-70">
        {orient.left}
      </div>
      <div className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 cv-hud text-[10px] opacity-70">
        {orient.right}
      </div>

      {/* Bottom HUD Bar (Calm Default vs Detailed Technical Readout) */}
      {detailedHud ? (
        <div className="pointer-events-none absolute bottom-2.5 inset-x-3 flex items-end justify-between gap-2 z-10">
          <div
            className={`flex items-end gap-2.5 min-w-0 shrink ${hudPillBackdrop} px-2 py-0.5 rounded-[var(--radius-control)] cv-hud text-[10px] text-white`}
          >
            <div className="tabular-nums whitespace-nowrap normal-case">
              <span>{tubeTelemetry.kVp} kV</span>
              <span className="mx-1.5 text-[#94a3b8]">·</span>
              <span>{tubeTelemetry.mA} mA</span>
              {viewportSize.w >= 540 && (
                <>
                  <span className="mx-1.5 text-[#94a3b8]">·</span>
                  <span>{isCine ? '0.1 Cu' : '0.4 Cu'}</span>
                  <span className="mx-1.5 text-[#94a3b8]">·</span>
                  <span>SID 115</span>
                </>
              )}
            </div>
            {viewportSize.w >= 430 && (
              <div className="flex flex-col items-center shrink-0">
                <span className="text-[9px] text-[#d2dae4] normal-case leading-none mb-0.5">10 mm</span>
                <div
                  style={{ width: `${scaleBarPx}px` }}
                  className="h-[3px] border-x border-b border-white/90"
                />
              </div>
            )}
          </div>

          <div
            className={`shrink-0 whitespace-nowrap text-right tabular-nums ${hudPillBackdrop} px-2 py-0.5 rounded-[var(--radius-control)] cv-hud text-[10px] normal-case text-[#e2e8f0]`}
          >
            <span>PSD {Math.round(simState.skinDose.peakSkinDoseMgy)} mGy</span>
            {viewportSize.w >= 340 && (
              <>
                <span className="mx-1.5 text-[#94a3b8]">·</span>
                <span>DAP {(simState.metrics.dapMgyCm2 / 1000).toFixed(1)} Gy·cm²</span>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="pointer-events-none absolute bottom-2.5 inset-x-3 flex items-end justify-between gap-2 z-10">
          <div className="flex items-center gap-2 min-w-0">
            {hasPinsAvailable && (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setPinsVisible((v) => !v)}
                title={
                  pinsVisible
                    ? 'Hide landing zone markers & anatomical pins'
                    : 'Show landing zone markers & anatomical pins'
                }
                className={`pointer-events-auto cv-btn cv-btn-sm h-[24px] px-2 text-[11px] ${
                  pinsVisible
                    ? 'cv-btn-on'
                    : 'bg-[#060d18]/80 backdrop-blur-[2px] border border-white/20 text-[#e2e8f0] hover:text-white hover:bg-black/90'
                }`}
              >
                <MapPin className="w-3 h-3" />
                Pins
              </button>
            )}
            {!liveXray && !replayFrameUrl && viewportSize.w >= 380 && (
              <span
                className={`cv-hud text-[#d2dae4] normal-case tracking-normal text-[11px] ${hudPillBackdrop} px-2 py-0.5 rounded-[var(--radius-control)] truncate`}
              >
                Drag to angle · Scroll to zoom
              </span>
            )}
          </div>

          <div
            className={`shrink-0 flex flex-col items-center ${hudPillBackdrop} px-2 py-1 rounded-[var(--radius-control)]`}
          >
            <span className="cv-hud text-[#d2dae4] normal-case text-[9.5px] leading-none mb-1">
              10 mm
            </span>
            <div
              style={{ width: `${scaleBarPx}px` }}
              className="h-[3px] border-x border-b border-white/90"
            />
          </div>
        </div>
      )}
    </div>
  );
};
