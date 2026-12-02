import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  CopyPlus,
  Download,
  HeartPulse,
  Layers,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Tag,
  Trash2,
} from 'lucide-react';
import type { CardiacCase } from '../types/coronary';
import {
  extractMprSlice,
  parseNiftiBuffer,
  type CardiacCtaVolume,
} from '../engine/realCaseImporters';
import { BeatingHeart3D } from './BeatingHeart3D';

export interface CasePrepStudioProps {
  cases: CardiacCase[];
  activeCase: CardiacCase;
  onSelectCase: (caseId: string) => void;
  onLaunchCathLab: (selectedCase: CardiacCase, examMode: boolean) => void;
  onOpenUpcomingModal: (mode: 'import' | 'builder') => void;
  onCloneCase: (sourceCase: CardiacCase) => void;
  onEditUpcomingCase: (upcomingCase: CardiacCase) => void;
  onExportUpcomingCase: (upcomingCase: CardiacCase) => void;
  onDeleteUpcomingCase: (caseId: string) => void;
}

type WorklistFilter = 'all' | 'real' | 'upcoming';
type CtWindowPreset = 'cta' | 'calcium' | 'lung';

const CT_WINDOW_PRESETS: Record<
  CtWindowPreset,
  { label: string; shortLabel: string; ww: number; wl: number }
> = {
  cta: { label: 'CTA W800/L250', shortLabel: 'CTA 800/250', ww: 800, wl: 250 },
  calcium: { label: 'Calcium W1200/L400', shortLabel: 'Ca 1200/400', ww: 1200, wl: 400 },
  lung: { label: 'Lung W1500/L-500', shortLabel: 'Lung 1500/-500', ww: 1500, wl: -500 },
};

const realCtVolumeCache = new Map<string, CardiacCtaVolume>();

function sourceBadge(c: CardiacCase): { label: string; cls: string } {
  if (c.isUpcomingCase) {
    return { label: 'UPCOMING', cls: 'border-[#3882d6]/70 text-[#93c5fd] bg-[#132942]' };
  }
  if (c.hasRealCtMpr) {
    return { label: 'REAL 3D CT', cls: 'border-[#38bdf8]/70 text-[#bae6fd] bg-[#0e2638]' };
  }
  const kind = c.provenance?.sourceKind;
  if (kind === 'VMR_REAL_CTA') {
    return { label: 'REAL VMR', cls: 'border-[#2d936c]/70 text-[#8ee5be] bg-[#0f2920]' };
  }
  if (kind === 'IMAGECAS_X_REAL_CTA' || kind === 'ASOCA_REAL_CTA' || c.provenance?.isRealHumanAnatomy) {
    return { label: 'REAL CCTA', cls: 'border-[#2d936c]/70 text-[#8ee5be] bg-[#0f2920]' };
  }
  return { label: 'CURRICULUM', cls: 'border-[#324156] text-slate-300 bg-[#121823]' };
}

function syndromeBadge(c: CardiacCase): { label: string; cls: string } {
  if (c.clinicalSyndrome === 'STEMI') {
    return { label: 'STEMI', cls: 'border-[#cf4a4a]/70 text-[#fca5a5] bg-[#2c1216]' };
  }
  if (c.clinicalSyndrome === 'CTO PCI') {
    return { label: 'CTO', cls: 'border-[#cf4a4a]/70 text-[#fca5a5] bg-[#2c1216]' };
  }
  if (c.shouldDeferPci || c.urgencyTag === 'PHYSIOLOGY') {
    return { label: 'PHYSIOLOGY', cls: 'border-[#2f6ea8]/70 text-[#93c5fd] bg-[#122437]' };
  }
  if (c.initialLesion.calcificationArcDeg >= 180) {
    return { label: 'CALCIFIC', cls: 'border-[#d99b26]/70 text-[#f5ce7a] bg-[#281f0d]' };
  }
  if (c.clinicalSyndrome === 'Bypass Graft PCI') {
    return { label: 'CABG SVG', cls: 'border-[#d99b26]/70 text-[#f5ce7a] bg-[#281f0d]' };
  }
  if (c.clinicalSyndrome === 'Aneurysm / Diagnostic') {
    return { label: 'KAWASAKI', cls: 'border-[#7c6cb8]/70 text-[#c4b5fd] bg-[#19162b]' };
  }
  return { label: 'COMPLEX', cls: 'border-[#7c6cb8]/70 text-[#c4b5fd] bg-[#19162b]' };
}

function formatViewAngle(laoRaoDeg: number, cranCaudDeg: number): string {
  const lr = Math.round(laoRaoDeg);
  const cc = Math.round(cranCaudDeg);
  const lrStr = lr === 0 ? 'AP 0°' : lr > 0 ? `LAO ${lr}°` : `RAO ${Math.abs(lr)}°`;
  const ccStr = cc === 0 ? '0°' : cc > 0 ? `CRAN ${cc}°` : `CAUD ${Math.abs(cc)}°`;
  return `${lrStr} ${ccStr}`;
}

function formatDominance(dom?: string): string {
  if (dom === 'left') return 'Left-Dom';
  if (dom === 'codominant') return 'Co-Dom';
  return 'Right-Dom';
}

/** Synthesizes a 3-beat Lead II ECG SVG path faithfully reflecting baseline ST-segment elevation. */
function buildPreviewEcgPath(stElevationMm: number, width: number, height: number): string {
  const beats = 3;
  const samples = 210;
  const baseY = height * 0.66;
  const ampScale = height * 0.36;
  const stShift = Math.max(0, Math.min(4.5, stElevationMm)) * 0.14;

  const gauss = (x: number, mu: number, sigma: number, a: number) => {
    const d = (x - mu) / sigma;
    return a * Math.exp(-0.5 * d * d);
  };

  const parts: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const u = i / samples;
    const phase = (u * beats) % 1;
    let mv =
      gauss(phase, 0.12, 0.026, 0.16) +
      gauss(phase, 0.21, 0.009, -0.14) +
      gauss(phase, 0.235, 0.011, 1.05) +
      gauss(phase, 0.262, 0.011, -0.26) +
      gauss(phase, 0.45, 0.055, 0.28 + stShift * 0.55);

    if (stShift > 0.01 && phase >= 0.265 && phase <= 0.48) {
      const t = (phase - 0.265) / (0.48 - 0.265);
      const env = Math.sin(Math.min(1, Math.max(0, t)) * Math.PI);
      mv += stShift * (0.68 * env + 0.32 * Math.exp(-Math.pow((t - 0.28) / 0.26, 2)));
    }

    const x = (u * width).toFixed(1);
    const y = Math.max(3, Math.min(height - 3, baseY - mv * ampScale)).toFixed(1);
    parts.push(`${i === 0 ? 'M' : 'L'}${x},${y}`);
  }
  return parts.join(' ');
}

interface RealCtMprPaneProps {
  volume: CardiacCtaVolume;
  axis: 'axial' | 'coronal' | 'sagittal';
  slices: [number, number, number];
  windowWidth: number;
  windowCenter: number;
  onChangeSlice: (axis: 'axial' | 'coronal' | 'sagittal', nextIdx: number) => void;
  onCrosshairPick: (nextSlices: [number, number, number]) => void;
}

const RealCtMprPane: React.FC<RealCtMprPaneProps> = ({
  volume,
  axis,
  slices,
  windowWidth,
  windowCenter,
  onChangeSlice,
  onCrosshairPick,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);

  const [nx, ny, nz] = volume.dims;
  const [sx, sy, sz] = volume.spacingMm;
  const maxIndex = axis === 'axial' ? nz - 1 : axis === 'coronal' ? ny - 1 : nx - 1;
  const index = axis === 'axial' ? slices[2] : axis === 'coronal' ? slices[1] : slices[0];

  const physW = axis === 'sagittal' ? ny * sy : nx * sx;
  const physH = axis === 'axial' ? ny * sy : nz * sz;
  const aspect = Math.max(0.55, Math.min(1.85, physW / Math.max(1, physH)));

  const sliceData = useMemo(
    () => extractMprSlice(volume, axis, index, windowWidth, windowCenter),
    [volume, axis, index, windowWidth, windowCenter]
  );

  // Compute orthogonal crosshair normalized position (0..1)
  const crossU =
    axis === 'sagittal'
      ? slices[1] / Math.max(1, ny - 1)
      : slices[0] / Math.max(1, nx - 1);
  const crossV =
    axis === 'axial'
      ? slices[1] / Math.max(1, ny - 1)
      : (nz - 1 - slices[2]) / Math.max(1, nz - 1);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderW = 320;
    const renderH = Math.max(140, Math.round(renderW / aspect));
    if (canvas.width !== renderW || canvas.height !== renderH) {
      canvas.width = renderW;
      canvas.height = renderH;
    }

    if (!offscreenRef.current) {
      offscreenRef.current = document.createElement('canvas');
    }
    const off = offscreenRef.current;
    if (off.width !== sliceData.width || off.height !== sliceData.height) {
      off.width = sliceData.width;
      off.height = sliceData.height;
    }
    const offCtx = off.getContext('2d');
    const ctx = canvas.getContext('2d');
    if (!offCtx || !ctx) return;

    const imgData = new ImageData(
      new Uint8ClampedArray(sliceData.rgba),
      sliceData.width,
      sliceData.height
    );
    offCtx.putImageData(imgData, 0, 0);

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, renderW, renderH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(off, 0, 0, renderW, renderH);

    // Subtle radiology orthogonal reference crosshairs
    const cx = Math.round(crossU * renderW) + 0.5;
    const cy = Math.round(crossV * renderH) + 0.5;
    const gap = 8;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle =
      axis === 'axial'
        ? 'rgba(56, 189, 248, 0.55)'
        : axis === 'coronal'
          ? 'rgba(52, 211, 153, 0.55)'
          : 'rgba(245, 206, 122, 0.55)';
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, Math.max(0, cy - gap));
    ctx.moveTo(cx, Math.min(renderH, cy + gap));
    ctx.lineTo(cx, renderH);
    ctx.moveTo(0, cy);
    ctx.lineTo(Math.max(0, cx - gap), cy);
    ctx.moveTo(Math.min(renderW, cx + gap), cy);
    ctx.lineTo(renderW, cy);
    ctx.stroke();
    ctx.restore();
  }, [sliceData, aspect, crossU, crossV, axis]);

  const markers =
    axis === 'axial'
      ? { top: 'A', bottom: 'P', left: 'R', right: 'L', title: 'AXIAL', coord: 'Z', accent: 'text-[#38bdf8]' }
      : axis === 'coronal'
        ? { top: 'S', bottom: 'I', left: 'R', right: 'L', title: 'CORONAL', coord: 'Y', accent: 'text-[#34d399]' }
        : { top: 'S', bottom: 'I', left: 'A', right: 'P', title: 'SAGITTAL', coord: 'X', accent: 'text-[#f5ce7a]' };

  const handleWheel: React.WheelEventHandler<HTMLDivElement> = (e) => {
    const dir = e.deltaY > 0 ? 1 : -1;
    const next = Math.max(0, Math.min(maxIndex, index + dir));
    if (next !== index) onChangeSlice(axis, next);
  };

  const handleCanvasClick: React.MouseEventHandler<HTMLCanvasElement> = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const next: [number, number, number] = [...slices];
    if (axis === 'axial') {
      next[0] = Math.round(u * (nx - 1));
      next[1] = Math.round(v * (ny - 1));
    } else if (axis === 'coronal') {
      next[0] = Math.round(u * (nx - 1));
      next[2] = Math.round((1 - v) * (nz - 1));
    } else {
      next[1] = Math.round(u * (ny - 1));
      next[2] = Math.round((1 - v) * (nz - 1));
    }
    onCrosshairPick(next);
  };

  return (
    <div
      onWheel={handleWheel}
      className="min-w-0 min-h-0 flex flex-col rounded-md bg-[#05070b] border border-[#243041] overflow-hidden"
    >
      <div className="h-6 px-2 bg-[#0d121a] border-b border-[#1f2937] flex items-center justify-between gap-1 font-mono text-[10px] shrink-0">
        <span className={`font-semibold tracking-wider ${markers.accent}`}>{markers.title}</span>
        <span className="text-slate-300 tabular-nums">
          {markers.coord} {index + 1}/{maxIndex + 1}
          <span className="text-slate-500 ml-1">
            ({sliceData.sliceMm >= 0 ? '+' : ''}
            {sliceData.sliceMm.toFixed(0)} mm)
          </span>
        </span>
      </div>

      <div className="relative flex-1 min-h-0 bg-black flex items-center justify-center p-1 overflow-hidden">
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          title="Click to reposition 3-plane crosshairs · Scroll wheel to scrub slices"
          style={{ aspectRatio: `${physW} / ${physH}` }}
          className="max-w-full max-h-full w-auto h-auto object-contain cursor-crosshair block"
        />
        {/* DICOM LPS Orientation Markers */}
        <span className="pointer-events-none absolute top-1 left-1/2 -translate-x-1/2 font-mono text-[9.5px] font-bold text-slate-300/80">
          {markers.top}
        </span>
        <span className="pointer-events-none absolute bottom-1 left-1/2 -translate-x-1/2 font-mono text-[9.5px] font-bold text-slate-300/80">
          {markers.bottom}
        </span>
        <span className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 font-mono text-[9.5px] font-bold text-slate-300/80">
          {markers.left}
        </span>
        <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 font-mono text-[9.5px] font-bold text-slate-300/80">
          {markers.right}
        </span>
      </div>

      <div className="h-6 px-2 bg-[#0b0f17] border-t border-[#1f2937] flex items-center gap-2 shrink-0">
        <input
          type="range"
          min={0}
          max={maxIndex}
          step={1}
          value={index}
          onChange={(e) => onChangeSlice(axis, Number(e.target.value))}
          aria-label={`${markers.title} slice index`}
          className="w-full h-1.5 accent-[#3882d6] cursor-pointer"
        />
      </div>
    </div>
  );
};

export const CasePrepStudio: React.FC<CasePrepStudioProps> = ({
  cases,
  activeCase,
  onSelectCase,
  onLaunchCathLab,
  onOpenUpcomingModal,
  onCloneCase,
  onEditUpcomingCase,
  onExportUpcomingCase,
  onDeleteUpcomingCase,
}) => {
  const [examMode, setExamMode] = useState(false);
  const [filter, setFilter] = useState<WorklistFilter>('all');
  const [dossierTab, setDossierTab] = useState<'dossier' | 'qca'>('dossier');
  const [previewMode, setPreviewMode] = useState<'heart3d' | 'ct_mpr'>('heart3d');
  const [showScctLabels, setShowScctLabels] = useState(true);
  const [showCalloutPins, setShowCalloutPins] = useState(true);

  const [ctVolume, setCtVolume] = useState<CardiacCtaVolume | null>(null);
  const [ctLoading, setCtLoading] = useState(false);
  const [ctError, setCtError] = useState<string | null>(null);
  const [ctPreset, setCtPreset] = useState<CtWindowPreset>('cta');
  const [ctSlices, setCtSlices] = useState<[number, number, number]>([48, 48, 36]);

  const hasCtMpr = Boolean(activeCase.ctMprUrl);
  const effectivePreviewMode: 'heart3d' | 'ct_mpr' =
    hasCtMpr && !examMode && previewMode === 'ct_mpr' ? 'ct_mpr' : 'heart3d';

  // Snap back to 3D Heart if switching to a case without a paired full-volume CT MPR
  useEffect(() => {
    if (!activeCase.ctMprUrl) {
      setPreviewMode('heart3d');
    }
  }, [activeCase.id, activeCase.ctMprUrl]);

  // Fetch & cache real patient NIfTI-1 Cardiac CT volume when Real CT MPR mode is open
  useEffect(() => {
    const url = activeCase.ctMprUrl;
    if (effectivePreviewMode !== 'ct_mpr' || !url) return;

    const cached = realCtVolumeCache.get(url);
    if (cached) {
      setCtVolume(cached);
      setCtError(null);
      setCtLoading(false);
      setCtSlices([
        Math.floor(cached.dims[0] / 2),
        Math.floor(cached.dims[1] / 2),
        Math.floor(cached.dims[2] / 2),
      ]);
      return;
    }

    let cancelled = false;
    setCtLoading(true);
    setCtError(null);

    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status} fetching real CT volume`);
        return res.arrayBuffer();
      })
      .then((buf) => parseNiftiBuffer(buf, url))
      .then((vol) => {
        if (cancelled) return;
        realCtVolumeCache.set(url, vol);
        setCtVolume(vol);
        setCtSlices([
          Math.floor(vol.dims[0] / 2),
          Math.floor(vol.dims[1] / 2),
          Math.floor(vol.dims[2] / 2),
        ]);
        setCtLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setCtError(err instanceof Error ? err.message : 'Unable to load real CT volume');
        setCtLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [effectivePreviewMode, activeCase.ctMprUrl]);

  const realCount = useMemo(
    () => cases.filter((c) => !c.isUpcomingCase && c.provenance?.isRealHumanAnatomy).length,
    [cases]
  );
  const upcomingCount = useMemo(() => cases.filter((c) => Boolean(c.isUpcomingCase)).length, [cases]);

  const filteredCases = useMemo(() => {
    if (filter === 'real') {
      return cases.filter((c) => !c.isUpcomingCase && c.provenance?.isRealHumanAnatomy);
    }
    if (filter === 'upcoming') {
      return cases.filter((c) => Boolean(c.isUpcomingCase));
    }
    return cases;
  }, [cases, filter]);

  const ecgPath = useMemo(
    () => buildPreviewEcgPath(activeCase.baselineStElevationMm, 340, 48),
    [activeCase.baselineStElevationMm]
  );

  const activeSource = sourceBadge(activeCase);
  const activeSyndrome = syndromeBadge(activeCase);
  const ann = activeCase.lesionAnnotation;
  const prof = activeCase.patientProfile;
  const prov = activeCase.provenance;
  const pinsCount = activeCase.calloutPins?.length ?? 0;

  const viewText = activeCase.defaultView.viewName
    ? `${activeCase.defaultView.viewName} (${formatViewAngle(
        activeCase.defaultView.laoRaoDeg,
        activeCase.defaultView.cranCaudDeg
      )})`
    : formatViewAngle(activeCase.defaultView.laoRaoDeg, activeCase.defaultView.cranCaudDeg);

  return (
    <div className="flex-1 min-h-0 flex bg-[#080c12] overflow-hidden select-none">
      {/* LEFT WORKLIST — Real Annotated Human Cases & Upcoming Rehearsals */}
      <aside className="w-[300px] xl:w-[330px] shrink-0 bg-[#0d121a] border-r border-[#243041] flex flex-col min-h-0">
        {/* Worklist Header + Filter Pills */}
        <div className="px-2.5 pt-2 pb-1.5 border-b border-[#243041] space-y-1.5 shrink-0">
          <div className="flex items-center justify-between px-0.5">
            <span className="hosp-zone-label">Cath Lab Worklist</span>
            <span className="text-[10px] font-mono text-slate-400 tabular-nums">
              {cases.length} Total
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1 bg-[#080c12] border border-[#243041] rounded p-0.5">
            {(
              [
                ['all', `All (${cases.length})`],
                ['real', `Real (${realCount})`],
                ['upcoming', `Upcoming (${upcomingCount})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`h-6 rounded-[3px] text-[10.5px] font-semibold transition-colors whitespace-nowrap ${
                  filter === id
                    ? 'bg-[#2166b8] text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Case Cards */}
        <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
          {filteredCases.length === 0 ? (
            <div className="rounded-md border border-dashed border-[#324156] bg-[#0a0f16] p-4 text-center space-y-2">
              <div className="text-[12px] font-semibold text-slate-200">No Upcoming Cases Yet</div>
              <p className="text-[11px] text-slate-400 leading-snug">
                Import a patient `.vtp` / `.nii.gz` / `.dcm` / `.png` scan locally or build tomorrow&apos;s case in 60 seconds.
              </p>
              <button
                type="button"
                onClick={() => onOpenUpcomingModal('builder')}
                className="hosp-btn hosp-btn-primary h-7 px-3 text-[11px]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Upcoming Case</span>
              </button>
            </div>
          ) : (
            filteredCases.map((c) => {
              const selected = c.id === activeCase.id;
              const sTag = sourceBadge(c);
              const synTag = syndromeBadge(c);
              const cAnn = c.lesionAnnotation;
              const cProf = c.patientProfile;

              return (
                <div
                  key={c.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectCase(c.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectCase(c.id);
                    }
                  }}
                  className={`w-full text-left rounded-md border px-2.5 py-1.5 transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[#162d47] border-[#3882d6] border-l-2 border-l-[#5299d3]'
                      : 'bg-[#111722] border-[#243041] hover:bg-[#161e2b] hover:border-[#324156]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-0.5">
                    <div className="flex items-center gap-1 min-w-0">
                      <span
                        className={`px-1 py-[1px] rounded border text-[8.5px] font-mono font-semibold tracking-wide shrink-0 ${sTag.cls}`}
                      >
                        {sTag.label}
                      </span>
                      <span
                        className={`px-1 py-[1px] rounded border text-[8.5px] font-mono font-semibold tracking-wide shrink-0 ${synTag.cls}`}
                      >
                        {synTag.label}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 tabular-nums shrink-0">
                      {cProf?.caseCode ?? `${c.patientAge}${c.patientSex}`}
                    </span>
                  </div>

                  <div className="text-[12px] font-semibold text-slate-100 leading-snug truncate">
                    {c.shortTitle}
                  </div>

                  <div className="mt-0.5 flex items-center justify-between gap-1.5 text-[10px] text-slate-400 font-mono tabular-nums">
                    <span className="truncate">
                      {cAnn ? cAnn.scctLabel : c.targetVesselLabel} · {c.initialLesion.initialStenosisPct}%
                    </span>
                    <span className="shrink-0 text-slate-300">
                      {cAnn?.jCto
                        ? `J-CTO ${cAnn.jCto.totalScore}`
                        : cAnn
                          ? `SYN ${cAnn.syntax.totalScore}`
                          : ''}
                      {c.initialLesion.calcificationArcDeg >= 180
                        ? ` · Ca ${c.initialLesion.calcificationArcDeg}°`
                        : ''}
                    </span>
                  </div>

                  {c.isUpcomingCase && (
                    <div className="mt-1 pt-1 border-t border-[#243041]/80 flex items-center justify-between gap-1">
                      <span className="text-[9.5px] text-[#93c5fd] truncate">
                        {cProf?.scheduledAtLabel ?? 'Local Rehearsal'}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEditUpcomingCase(c);
                          }}
                          title="Edit upcoming case"
                          className="p-1 rounded hover:bg-[#24344c] text-slate-400 hover:text-slate-100"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onExportUpcomingCase(c);
                          }}
                          title="Export portable .corovist.json"
                          className="p-1 rounded hover:bg-[#24344c] text-slate-400 hover:text-slate-100"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteUpcomingCase(c.id);
                          }}
                          title="Delete upcoming case"
                          className="p-1 rounded hover:bg-[#3a1a1f] text-slate-400 hover:text-[#fca5a5]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Sticky Footer CTA — Practice Your Upcoming Case */}
        <div className="p-2 border-t border-[#243041] bg-[#0a0e15] shrink-0">
          <button
            type="button"
            onClick={() => onOpenUpcomingModal('import')}
            className="w-full hosp-btn hosp-btn-active h-10 px-3 justify-between text-left"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-5 h-5 rounded bg-[#2166b8] text-white flex items-center justify-center shrink-0">
                <Plus className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0 leading-tight">
                <div className="text-[11.5px] font-semibold text-slate-50 truncate">
                  Practice Upcoming Case
                </div>
                <div className="text-[9.5px] text-slate-400 truncate">
                  Import Scan (.vtp/.nii/.dcm/.png) or Build
                </div>
              </div>
            </div>
            <ArrowRight className="w-3.5 h-3.5 text-[#93c5fd] shrink-0" />
          </button>
        </div>
      </aside>

      {/* RIGHT PRE-OP PLANNING DECK (strict zero scroll at 1440×900 & 1280×800) */}
      <main className="flex-1 min-w-0 flex flex-col gap-1.5 p-2 overflow-hidden">
        {/* Top Case Banner & Launch Bar (~54px) */}
        <div className="hosp-panel px-3 py-1.5 flex items-center justify-between gap-2.5 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`shrink-0 px-1.5 py-[1px] rounded border text-[9px] font-mono font-semibold ${activeSource.cls}`}
              >
                {activeSource.label}
              </span>
              <span
                className={`shrink-0 px-1.5 py-[1px] rounded border text-[9px] font-mono font-semibold ${activeSyndrome.cls}`}
              >
                {activeSyndrome.label}
              </span>
              <h1 className="text-[13.5px] xl:text-[14px] font-semibold text-slate-50 truncate">
                {activeCase.title}
              </h1>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400 font-mono tabular-nums truncate">
              {activeCase.patientAge}
              {activeCase.patientSex} · {formatDominance(prof?.dominance ?? activeCase.graph.dominance)} · EF{' '}
              {activeCase.lvefPct}%
              {prof ? (
                <>
                  {' '}
                  · eGFR {prof.egfrMlMin}{' '}
                  <span className="text-slate-500">(Max {prof.contrastBudgetMl} mL)</span>
                </>
              ) : null}
              {ann ? (
                <>
                  {' '}
                  · <span className="text-slate-200">SYNTAX {ann.syntax.totalScore}</span> · Fujino{' '}
                  {ann.fujinoCalciumScore}/4
                </>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onCloneCase(activeCase)}
              title="Clone this real anatomy into the 60-Second Case Builder to modify lesion or vitals"
              className="hosp-btn h-8 px-2.5 text-[11px] shrink-0"
            >
              <CopyPlus className="w-3.5 h-3.5 text-[#93c5fd]" />
              <span className="hidden xl:inline">Clone &amp; Modify</span>
              <span className="xl:hidden">Clone</span>
            </button>

            <div
              role="group"
              aria-label="Session mode"
              title="Exam Mode hides 3D Heart, IVUS/OCT, StentBoost, Proctor, Guidance, and live TIMI"
              className="flex items-center bg-[#090d13] border border-[#243041] rounded-md p-0.5 h-8"
            >
              <button
                type="button"
                onClick={() => setExamMode(false)}
                className={`px-2 h-full rounded-[4px] text-[11px] font-semibold transition-colors ${
                  !examMode
                    ? 'bg-[#1e2c40] text-slate-100 border border-[#3a4d66]'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Practice
              </button>
              <button
                type="button"
                onClick={() => setExamMode(true)}
                className={`px-2 h-full rounded-[4px] text-[11px] font-semibold transition-colors ${
                  examMode
                    ? 'bg-[#2b210e] text-[#f5ce7a] border border-[#d99b26]/70'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Exam
              </button>
            </div>

            <button
              type="button"
              onClick={() => onLaunchCathLab(activeCase, examMode)}
              className="hosp-btn hosp-btn-primary h-8 px-3.5 text-[12.5px] font-semibold shrink-0"
            >
              <span>Open in Cath Lab</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Slim 1-Line Pre-Op Sizing & Working View Strip (28px) */}
        <div className="h-7 shrink-0 px-3 rounded-md bg-[#0d121a] border border-[#243041] flex items-center justify-between gap-2 text-[10.5px] xl:text-[11px] font-mono tabular-nums text-slate-300 overflow-hidden">
          <div className="flex items-center gap-1.5 min-w-0 truncate">
            <span className="font-sans text-[10px] font-semibold uppercase tracking-wider text-[#8cc0ea] shrink-0">
              Pre-Op Plan
            </span>
            <span className="text-slate-600 shrink-0">|</span>
            <span className="truncate">
              <span className="text-slate-500">Access:</span> {activeCase.accessRoute}
              <span className="text-slate-600 mx-1.5">·</span>
              <span className="text-slate-500">Guide:</span>{' '}
              <span className="text-slate-100 font-semibold">{activeCase.recommendedGuide}</span>
              <span className="text-slate-600 mx-1.5">·</span>
              <span className="text-slate-500">Target:</span>{' '}
              <span className="text-slate-100">{ann?.scctLabel ?? activeCase.targetVesselLabel}</span>
              <span className="text-slate-600 mx-1.5">·</span>
              <span className="text-slate-500">RVD:</span>{' '}
              {activeCase.initialLesion.referenceDiameterMm.toFixed(1)} mm
              <span className="text-slate-600 mx-1.5">·</span>
              <span className="text-slate-500">View:</span>{' '}
              <span className="text-slate-100">{viewText}</span>
            </span>
          </div>
          <span className="hidden xl:inline text-[10.5px] text-[#93c5fd] shrink-0">
            {activeCase.recommendedStentLabel}
          </span>
        </div>

        {/* Fixed-Height (124px) Tabbed [Clinical Dossier | QCA & Scores] + Live ECG Row */}
        <div className="grid grid-cols-1 lg:grid-cols-[1.45fr_1fr] gap-1.5 h-[124px] shrink-0">
          {/* Left Tabbed Clinical Dossier / QCA & Scores Card */}
          <div className="hosp-panel px-2.5 py-1.5 flex flex-col justify-between overflow-hidden">
            <div className="flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center bg-[#080c12] border border-[#243041] rounded p-0.5">
                <button
                  type="button"
                  onClick={() => setDossierTab('dossier')}
                  className={`px-2 py-0.5 rounded-[3px] text-[10.5px] font-semibold transition-colors ${
                    dossierTab === 'dossier'
                      ? 'bg-[#2166b8] text-white'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  Clinical Dossier
                </button>
                <button
                  type="button"
                  onClick={() => setDossierTab('qca')}
                  className={`px-2 py-0.5 rounded-[3px] text-[10.5px] font-semibold transition-colors ${
                    dossierTab === 'qca'
                      ? 'bg-[#2166b8] text-white'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  QCA &amp; Scores
                </button>
              </div>
              {prov && (
                <span className="text-[10px] font-mono text-slate-400 truncate">
                  {prov.repositoryLabel} · {prov.licenseLabel}
                </span>
              )}
            </div>

            {dossierTab === 'dossier' ? (
              <div className="flex-1 min-h-0 flex flex-col justify-between pt-1 overflow-hidden">
                <p className="text-[11px] text-slate-300 leading-snug line-clamp-2">
                  {activeCase.presentation}
                </p>
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 overflow-hidden max-h-[30px]">
                  {activeCase.preOpHighlights.slice(0, 2).map((hl) => (
                    <span
                      key={hl}
                      className="inline-flex items-center gap-1 text-[10.5px] text-slate-400 truncate max-w-full"
                    >
                      <CheckCircle2 className="w-3 h-3 text-[#468ad4] shrink-0" />
                      <span className="truncate">{hl}</span>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex-1 min-h-0 grid grid-cols-3 grid-rows-2 gap-1 pt-1 font-mono tabular-nums text-[10px]">
                <div className="rounded bg-[#0a0f16] border border-[#232d3d] px-2 py-0.5 flex flex-col justify-center leading-tight min-h-0">
                  <span className="text-[8.5px] leading-tight text-slate-500">SYNTAX I</span>
                  <span className="text-[11px] leading-tight font-bold text-slate-100 truncate">
                    {ann ? `${ann.syntax.totalScore} · ${ann.syntax.tier.split(' ')[0]}` : '—'}
                  </span>
                </div>
                <div className="rounded bg-[#0a0f16] border border-[#232d3d] px-2 py-0.5 flex flex-col justify-center leading-tight min-h-0">
                  <span className="text-[8.5px] leading-tight text-slate-500">FUJINO Ca²⁺ / CLASS</span>
                  <span className="text-[11px] leading-tight font-bold text-[#f5ce7a] truncate">
                    {ann ? `${ann.fujinoCalciumScore}/4 · Type ${ann.accAhaClass}` : '—'}
                  </span>
                </div>
                <div className="rounded bg-[#0a0f16] border border-[#232d3d] px-2 py-0.5 flex flex-col justify-center leading-tight min-h-0">
                  <span className="text-[8.5px] leading-tight text-slate-500">
                    {ann?.jCto ? 'J-CTO SCORE' : ann?.medinaClass ? 'BIFURCATION' : 'EST. PHYSIOLOGY'}
                  </span>
                  <span className="text-[11px] leading-tight font-bold text-[#93c5fd] truncate">
                    {ann?.jCto
                      ? `${ann.jCto.totalScore}/5 (${ann.jCto.difficulty})`
                      : ann?.medinaClass
                        ? `Medina ${ann.medinaClass} (${ann.bifurcationAngleDeg ?? 58}°)`
                        : ann?.baselineExpectedFfr !== undefined
                          ? `iFR ${ann.baselineExpectedIfr?.toFixed(2)} · FFR ${ann.baselineExpectedFfr.toFixed(2)}`
                          : '—'}
                  </span>
                </div>
                <div className="rounded bg-[#0a0f16] border border-[#232d3d] px-2 py-0.5 flex flex-col justify-center leading-tight min-h-0">
                  <span className="text-[8.5px] leading-tight text-slate-500">LANDING ZONES</span>
                  <span className="text-[10.5px] leading-tight text-slate-200 truncate">
                    {ann
                      ? `P ${ann.qca.rvdProxMm.toFixed(1)} → D ${ann.qca.rvdDistMm.toFixed(1)} mm`
                      : '—'}
                  </span>
                </div>
                <div className="rounded bg-[#0a0f16] border border-[#232d3d] px-2 py-0.5 flex flex-col justify-center leading-tight min-h-0">
                  <span className="text-[8.5px] leading-tight text-slate-500">QCA MLD / LENGTH</span>
                  <span className="text-[10.5px] leading-tight text-slate-200 truncate">
                    {ann
                      ? `${ann.qca.mldMm.toFixed(2)} mm · L ${ann.qca.lesionLengthMm.toFixed(0)} mm`
                      : '—'}
                  </span>
                </div>
                <div className="rounded bg-[#0a0f16] border border-[#232d3d] px-2 py-0.5 flex flex-col justify-center leading-tight min-h-0">
                  <span className="text-[8.5px] leading-tight text-slate-500">RENAL CEILING</span>
                  <span className="text-[10.5px] leading-tight text-[#8ee5be] truncate">
                    {prof ? `≤ ${prof.contrastBudgetMl} mL (eGFR ${prof.egfrMlMin})` : '≤ 180 mL'}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Right Live Lead II ECG + Provenance Metadata Card */}
          <div className="hosp-panel px-2.5 py-1.5 flex flex-col justify-between overflow-hidden">
            <div className="flex items-center justify-between text-[10.5px] font-mono shrink-0">
              <span className="flex items-center gap-1.5 font-sans font-semibold text-slate-200">
                <Activity className="w-3.5 h-3.5 text-[#22c55e]" />
                Lead II ECG
              </span>
              <span
                className={
                  activeCase.baselineStElevationMm >= 1.0
                    ? 'text-[#fca5a5] font-semibold'
                    : 'text-[#8ee5be]'
                }
              >
                {activeCase.baselineStElevationMm >= 1.0
                  ? `ST +${activeCase.baselineStElevationMm.toFixed(1)} mm`
                  : `NSR ${prof?.baselineHrBpm ?? 72} bpm`}
              </span>
            </div>

            <svg
              viewBox="0 0 340 48"
              className="w-full h-[46px] rounded bg-[#070a0f] border border-[#1d2736] block shrink-0"
            >
              {[12, 24, 36].map((y) => (
                <line key={y} x1="0" y1={y} x2="340" y2={y} stroke="#131c29" strokeWidth="0.8" />
              ))}
              {[68, 136, 204, 272].map((x) => (
                <line key={x} x1={x} y1="0" x2={x} y2="48" stroke="#131c29" strokeWidth="0.8" />
              ))}
              <path
                d={ecgPath}
                fill="none"
                stroke="#22c55e"
                strokeWidth="1.55"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>

            <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400 truncate shrink-0">
              <span className="truncate">{activeCase.ecgSummary}</span>
              <span className="shrink-0 text-slate-500">
                {activeCase.graph.orderedNodeIds.length} nodes
              </span>
            </div>
          </div>
        </div>

        {/* 3D Beating Heart / Real Human Cardiac CT 3-Plane MPR Pre-Op Preview (zero scroll!) */}
        <div className="flex-1 min-h-0 hosp-panel flex flex-col overflow-hidden">
          <div className="h-8 px-2.5 bg-[#0d121a] border-b border-[#243041] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {hasCtMpr && !examMode && (
                <div className="flex items-center bg-[#080c12] border border-[#243041] rounded p-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('heart3d')}
                    className={`h-5 px-2 rounded-[3px] text-[10.5px] font-semibold transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                      effectivePreviewMode === 'heart3d'
                        ? 'bg-[#2166b8] text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    <HeartPulse className="w-3 h-3" />
                    <span>3D Heart</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('ct_mpr')}
                    className={`h-5 px-2 rounded-[3px] text-[10.5px] font-semibold transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                      effectivePreviewMode === 'ct_mpr'
                        ? 'bg-[#2166b8] text-white'
                        : 'text-[#bae6fd] hover:text-white'
                    }`}
                  >
                    <Layers className="w-3 h-3" />
                    <span>Real CT MPR</span>
                  </button>
                </div>
              )}

              <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-200 min-w-0 truncate">
                {(!hasCtMpr || examMode) && (
                  <HeartPulse className="w-3.5 h-3.5 text-[#5299d3] shrink-0" />
                )}
                <span className="truncate">
                  {effectivePreviewMode === 'ct_mpr'
                    ? activeCase.ctMprLabel ?? 'Real Human Cardiac CTA (3-Plane MPR)'
                    : `3D Beating Coronary Anatomy — ${activeCase.targetVesselLabel}`}
                </span>
                {effectivePreviewMode === 'heart3d' && prov?.sourceSubjectId && (
                  <span className="hidden xl:inline text-[10px] font-mono text-slate-400 font-normal shrink-0">
                    ({prov.sourceSubjectId})
                  </span>
                )}
              </span>
            </div>

            {effectivePreviewMode === 'ct_mpr' ? (
              <div className="flex items-center gap-1 shrink-0">
                {(['cta', 'calcium', 'lung'] as const).map((presetKey) => {
                  const p = CT_WINDOW_PRESETS[presetKey];
                  return (
                    <button
                      key={presetKey}
                      type="button"
                      onClick={() => setCtPreset(presetKey)}
                      className={`hosp-btn h-5 px-2 text-[10px] font-mono ${
                        ctPreset === presetKey ? 'hosp-btn-active' : ''
                      }`}
                    >
                      <span className="hidden xl:inline">{p.label}</span>
                      <span className="xl:hidden">{p.shortLabel}</span>
                    </button>
                  );
                })}
                {ctVolume && (
                  <button
                    type="button"
                    onClick={() =>
                      setCtSlices([
                        Math.floor(ctVolume.dims[0] / 2),
                        Math.floor(ctVolume.dims[1] / 2),
                        Math.floor(ctVolume.dims[2] / 2),
                      ])
                    }
                    title="Reset 3-plane slices to aortic annulus center"
                    className="hosp-btn h-5 px-1.5 text-[10px]"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={examMode}
                  onClick={() => setShowScctLabels((v) => !v)}
                  title={
                    examMode
                      ? 'SCCT segment labels are hidden in Blind Exam Mode'
                      : 'Toggle SCCT 1–18 anatomical segment labels on the 3D beating heart'
                  }
                  className={`hosp-btn h-5 px-2 text-[10px] ${
                    !examMode && showScctLabels ? 'hosp-btn-active' : ''
                  }`}
                >
                  <Tag className="w-2.5 h-2.5" />
                  <span>Seg 1–18 Labels</span>
                </button>
                <button
                  type="button"
                  disabled={examMode}
                  onClick={() => setShowCalloutPins((v) => !v)}
                  title={
                    examMode
                      ? 'Anatomical callout pins are hidden in Blind Exam Mode'
                      : 'Toggle 4D-anchored landing zone & hazard callout pins'
                  }
                  className={`hosp-btn h-5 px-2 text-[10px] ${
                    !examMode && showCalloutPins ? 'hosp-btn-active' : ''
                  }`}
                >
                  <MapPin className="w-2.5 h-2.5" />
                  <span>Callout Pins ({pinsCount})</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 min-h-0 relative bg-[#070a0f] overflow-hidden">
            {effectivePreviewMode === 'ct_mpr' ? (
              <div className="w-full h-full flex flex-col p-2 gap-1.5 overflow-hidden">
                {ctLoading ? (
                  <div className="flex-1 flex flex-col items-center justify-center gap-2 text-slate-300">
                    <Loader2 className="w-5 h-5 animate-spin text-[#5299d3]" />
                    <span className="text-[12px] font-mono">
                      Loading Real Human Cardiac CT Volume (NIfTI-1)…
                    </span>
                  </div>
                ) : ctError ? (
                  <div className="flex-1 flex flex-col items-center justify-center gap-1.5 text-[#fca5a5]">
                    <span className="text-[12px] font-semibold">Unable to decode CT volume</span>
                    <span className="text-[11px] font-mono text-slate-400">{ctError}</span>
                  </div>
                ) : ctVolume ? (
                  <>
                    <div className="flex-1 min-h-0 grid grid-cols-3 gap-2 overflow-hidden">
                      {(['axial', 'coronal', 'sagittal'] as const).map((axis) => (
                        <RealCtMprPane
                          key={axis}
                          volume={ctVolume}
                          axis={axis}
                          slices={ctSlices}
                          windowWidth={CT_WINDOW_PRESETS[ctPreset].ww}
                          windowCenter={CT_WINDOW_PRESETS[ctPreset].wl}
                          onChangeSlice={(ax, nextIdx) =>
                            setCtSlices(([x, y, z]) =>
                              ax === 'axial'
                                ? [x, y, nextIdx]
                                : ax === 'coronal'
                                  ? [x, nextIdx, z]
                                  : [nextIdx, y, z]
                            )
                          }
                          onCrosshairPick={setCtSlices}
                        />
                      ))}
                    </div>

                    <div className="h-5 shrink-0 px-2 rounded bg-[#0c1118] border border-[#243041] flex items-center justify-between gap-2 font-mono text-[10px] text-slate-400 overflow-hidden">
                      <span className="truncate text-slate-300">
                        {activeCase.ctMprLabel ?? prov?.repositoryLabel ?? 'Real Human Cardiac CTA'}
                        {' · '}
                        {ctVolume.dims.join('×')} ({ctVolume.spacingMm.map((s) => s.toFixed(1)).join('×')} mm)
                      </span>
                      <span className="shrink-0 text-slate-400">
                        {CT_WINDOW_PRESETS[ctPreset].label} · Wheel/Click Crosshair · DICOM LPS
                      </span>
                    </div>
                  </>
                ) : null}
              </div>
            ) : (
              <BeatingHeart3D
                cardiacCase={activeCase}
                calloutPins={activeCase.calloutPins}
                lesionAnnotation={activeCase.lesionAnnotation}
                showScctLabels={!examMode && showScctLabels}
                showCalloutPins={!examMode && showCalloutPins}
                examMode={examMode}
                className="w-full h-full"
              />
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
