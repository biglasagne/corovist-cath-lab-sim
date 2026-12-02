import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, Loader2, RotateCcw } from 'lucide-react';
import type { CardiacCase, SegLabelId, Vec3 } from '../types/coronary';
import {
  extractMprSlice,
  parseNiftiBuffer,
  type CardiacCtaVolume,
} from '../engine/realCaseImporters';
import {
  COROVIST_SEG_LABELS,
  loadRealSegMask,
} from '../engine/realAnatomyAssets';

export type CtWindowPreset = 'cta' | 'calcium' | 'lung';

export const CT_WINDOW_PRESETS: Record<
  CtWindowPreset,
  { label: string; shortLabel: string; ww: number; wl: number }
> = {
  cta: { label: 'CTA W800/L250', shortLabel: 'CTA 800/250', ww: 800, wl: 250 },
  calcium: { label: 'Calcium W1200/L400', shortLabel: 'Ca 1200/400', ww: 1200, wl: 400 },
  lung: { label: 'Lung W1500/L-500', shortLabel: 'Lung 1500/-500', ww: 1500, wl: -500 },
};

export function createDefaultVisibleSegLabels(): Record<SegLabelId, boolean> {
  return {
    1: true,
    2: true,
    3: true,
    4: true,
    5: true,
    6: true,
    7: true,
    8: true,
  };
}

const SEG_RGB_TABLE: Record<number, [number, number, number]> = {};
for (const lbl of COROVIST_SEG_LABELS) {
  const hex = lbl.color.replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16) || 255;
  const g = parseInt(hex.slice(2, 4), 16) || 255;
  const b = parseInt(hex.slice(4, 6), 16) || 255;
  SEG_RGB_TABLE[lbl.id] = [r, g, b];
}

const mprVolumeUrlCache = new Map<string, CardiacCtaVolume>();

export interface RealCtMprViewerProps {
  cardiacCase?: CardiacCase | null;
  volume?: CardiacCtaVolume | null;
  inlineMprNiiGzBytes?: Uint8Array | null;
  ctMprUrl?: string;
  inlineSegMask?: Uint8Array | null;
  ctSegMaskUrl?: string;
  label?: string;
  /** 'horizontal' = 3 columns (full-width MPR); 'split-grid' = 2x2-like compact 2+1 grid (Split CT+3D); 'compact-row' = 3 compact columns (Modal) */
  layout?: 'horizontal' | 'split-grid' | 'compact-row';
  visibleLabels?: Record<SegLabelId, boolean>;
  onToggleLabel?: (labelId: SegLabelId) => void;
  showSegOverlay?: boolean;
  onToggleSegOverlay?: () => void;
  segOpacity?: number;
  onChangeSegOpacity?: (opacity: number) => void;
  windowPreset?: CtWindowPreset;
  onChangeWindowPreset?: (preset: CtWindowPreset) => void;
  hideWindowControls?: boolean;
  waypointsMm?: Vec3[];
  onAddWaypointMm?: (pt: Vec3) => void;
  onSliceMmChange?: (planesMm: { x: number; y: number; z: number } | null) => void;
  className?: string;
}

interface SingleMprPlaneProps {
  volume: CardiacCtaVolume;
  segMask: Uint8Array | null;
  cardiacCase?: CardiacCase | null;
  axis: 'axial' | 'coronal' | 'sagittal';
  slices: [number, number, number];
  windowWidth: number;
  windowCenter: number;
  showSegOverlay: boolean;
  segOpacity: number;
  visibleLabels: Record<SegLabelId, boolean>;
  waypointsMm?: Vec3[];
  onChangeSlice: (axis: 'axial' | 'coronal' | 'sagittal', nextIdx: number) => void;
  onCrosshairPick: (nextSlices: [number, number, number]) => void;
  onAddWaypointMm?: (pt: Vec3) => void;
  compact?: boolean;
}

const SingleMprPlane: React.FC<SingleMprPlaneProps> = ({
  volume,
  segMask,
  cardiacCase,
  axis,
  slices,
  windowWidth,
  windowCenter,
  showSegOverlay,
  segOpacity,
  visibleLabels,
  waypointsMm,
  onChangeSlice,
  onCrosshairPick,
  onAddWaypointMm,
  compact = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offCtRef = useRef<HTMLCanvasElement | null>(null);
  const offSegRef = useRef<HTMLCanvasElement | null>(null);

  const [nx, ny, nz] = volume.dims;
  const [sx, sy, sz] = volume.spacingMm;
  const [ox, oy, oz] = volume.originMm;
  const maxIndex = axis === 'axial' ? nz - 1 : axis === 'coronal' ? ny - 1 : nx - 1;
  const index = Math.max(
    0,
    Math.min(maxIndex, axis === 'axial' ? slices[2] : axis === 'coronal' ? slices[1] : slices[0])
  );

  const physW = axis === 'sagittal' ? ny * sy : nx * sx;
  const physH = axis === 'axial' ? ny * sy : nz * sz;
  const aspect = Math.max(0.55, Math.min(1.85, physW / Math.max(1, physH)));

  const sliceData = useMemo(
    () => extractMprSlice(volume, axis, index, windowWidth, windowCenter),
    [volume, axis, index, windowWidth, windowCenter]
  );

  const validSegMask =
    segMask && segMask.length === nx * ny * nz ? segMask : null;

  // Build 2D voxel-exact segmentation RGBA overlay (translucent interior + crisp 1-voxel contour)
  const segOverlayRgba = useMemo(() => {
    if (!showSegOverlay || !validSegMask) return null;
    const w = sliceData.width;
    const h = sliceData.height;
    const labelGrid = new Uint8Array(w * h);

    if (axis === 'axial') {
      const kOff = index * nx * ny;
      for (let y = 0; y < h; y++) {
        const rowOff = kOff + y * nx;
        const dstOff = y * w;
        for (let x = 0; x < w; x++) {
          const id = validSegMask[rowOff + x];
          if (id >= 1 && id <= 8 && visibleLabels[id as SegLabelId]) {
            labelGrid[dstOff + x] = id;
          }
        }
      }
    } else if (axis === 'coronal') {
      const jOff = index * nx;
      for (let row = 0; row < h; row++) {
        const k = nz - 1 - row;
        const kOff = k * nx * ny + jOff;
        const dstOff = row * w;
        for (let x = 0; x < w; x++) {
          const id = validSegMask[kOff + x];
          if (id >= 1 && id <= 8 && visibleLabels[id as SegLabelId]) {
            labelGrid[dstOff + x] = id;
          }
        }
      }
    } else {
      for (let row = 0; row < h; row++) {
        const k = nz - 1 - row;
        const kOff = k * nx * ny;
        const dstOff = row * w;
        for (let y = 0; y < w; y++) {
          const id = validSegMask[kOff + y * nx + index];
          if (id >= 1 && id <= 8 && visibleLabels[id as SegLabelId]) {
            labelGrid[dstOff + y] = id;
          }
        }
      }
    }

    const rgba = new Uint8ClampedArray(w * h * 4);
    const fillAlpha = Math.round(Math.max(0.08, Math.min(0.85, segOpacity)) * 255);
    const edgeAlpha = Math.round(Math.min(0.96, segOpacity + 0.52) * 255);

    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        const id = labelGrid[rowOff + x];
        if (id === 0) continue;
        const rgb = SEG_RGB_TABLE[id];
        if (!rgb) continue;

        const isEdge =
          x === 0 ||
          x === w - 1 ||
          y === 0 ||
          y === h - 1 ||
          labelGrid[rowOff + x - 1] !== id ||
          labelGrid[rowOff + x + 1] !== id ||
          labelGrid[rowOff - w + x] !== id ||
          labelGrid[rowOff + w + x] !== id;

        // Emphasize small coronary (6,7) and calcium (8) structures cleanly
        const smallStructBoost = id >= 6 ? Math.min(248, edgeAlpha + 18) : fillAlpha;
        const a = isEdge ? edgeAlpha : smallStructBoost;
        const off = (rowOff + x) * 4;
        rgba[off] = rgb[0];
        rgba[off + 1] = rgb[1];
        rgba[off + 2] = rgb[2];
        rgba[off + 3] = a;
      }
    }
    return rgba;
  }, [showSegOverlay, validSegMask, sliceData.width, sliceData.height, axis, index, nx, ny, nz, visibleLabels, segOpacity]);

  // Compute coronary centerline intersection points on this slice plane (|coord - sliceMm| <= 3.0 mm)
  const centerlineIntersections = useMemo(() => {
    const graph = cardiacCase?.graph;
    if (!graph) return [];
    const lesionSet = new Set(cardiacCase.initialLesion?.coveredNodeIds ?? []);
    const hits: Array<{ u: number; v: number; isLesion: boolean; isLca: boolean }> = [];
    const tolMm = 3.0;
    const spanX = Math.max(1, (nx - 1) * sx);
    const spanY = Math.max(1, (ny - 1) * sy);
    const spanZ = Math.max(1, (nz - 1) * sz);

    for (let i = 0; i < graph.orderedNodeIds.length; i++) {
      const node = graph.nodes[graph.orderedNodeIds[i]];
      if (!node || node.zone === 'aorta_root') continue;
      const p = node.position;
      let dist = Infinity;
      let u = 0;
      let v = 0;
      if (axis === 'axial') {
        dist = Math.abs(p.z - sliceData.sliceMm);
        u = (p.x - ox) / spanX;
        v = (p.y - oy) / spanY;
      } else if (axis === 'coronal') {
        dist = Math.abs(p.y - sliceData.sliceMm);
        u = (p.x - ox) / spanX;
        v = 1 - (p.z - oz) / spanZ;
      } else {
        dist = Math.abs(p.x - sliceData.sliceMm);
        u = (p.y - oy) / spanY;
        v = 1 - (p.z - oz) / spanZ;
      }
      if (dist <= tolMm && u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        hits.push({
          u,
          v,
          isLesion: lesionSet.has(node.id),
          isLca: node.territory !== 'RCA',
        });
      }
    }
    return hits;
  }, [cardiacCase, axis, sliceData.sliceMm, nx, ny, nz, sx, sy, sz, ox, oy, oz]);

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
    const renderW = compact ? 256 : 320;
    const renderH = Math.max(120, Math.round(renderW / aspect));
    if (canvas.width !== renderW || canvas.height !== renderH) {
      canvas.width = renderW;
      canvas.height = renderH;
    }

    if (!offCtRef.current) offCtRef.current = document.createElement('canvas');
    const offCt = offCtRef.current;
    if (offCt.width !== sliceData.width || offCt.height !== sliceData.height) {
      offCt.width = sliceData.width;
      offCt.height = sliceData.height;
    }
    const offCtCtx = offCt.getContext('2d');
    const ctx = canvas.getContext('2d');
    if (!offCtCtx || !ctx) return;

    offCtCtx.putImageData(
      new ImageData(new Uint8ClampedArray(sliceData.rgba), sliceData.width, sliceData.height),
      0,
      0
    );

    ctx.fillStyle = '#060d18';
    ctx.fillRect(0, 0, renderW, renderH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(offCt, 0, 0, renderW, renderH);

    // Composite voxel-exact AI segmentation mask (fill + 1px contour)
    if (segOverlayRgba) {
      if (!offSegRef.current) offSegRef.current = document.createElement('canvas');
      const offSeg = offSegRef.current;
      if (offSeg.width !== sliceData.width || offSeg.height !== sliceData.height) {
        offSeg.width = sliceData.width;
        offSeg.height = sliceData.height;
      }
      const offSegCtx = offSeg.getContext('2d');
      if (offSegCtx) {
        offSegCtx.putImageData(
          new ImageData(new Uint8ClampedArray(segOverlayRgba), sliceData.width, sliceData.height),
          0,
          0
        );
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(offSeg, 0, 0, renderW, renderH);
        ctx.restore();
      }
    }

    // Draw live glowing coronary centerline intersection cross-markers
    if (centerlineIntersections.length > 0 && showSegOverlay) {
      ctx.save();
      for (const hit of centerlineIntersections) {
        const px = hit.u * renderW;
        const py = hit.v * renderH;
        const rad = hit.isLesion ? 4.4 : 3.0;
        ctx.strokeStyle = hit.isLesion ? '#facc15' : hit.isLca ? '#4ade80' : '#34d399';
        ctx.lineWidth = hit.isLesion ? 1.6 : 1.25;
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = hit.isLesion ? 'rgba(250, 204, 21, 0.35)' : 'rgba(34, 197, 94, 0.25)';
        ctx.fill();
      }
      ctx.restore();
    }

    // Optional manual/auto-seeded waypoints projection (UpcomingCaseModal A2)
    if (waypointsMm && waypointsMm.length > 0) {
      const spanX = Math.max(1, (nx - 1) * sx);
      const spanY = Math.max(1, (ny - 1) * sy);
      const spanZ = Math.max(1, (nz - 1) * sz);
      const projectWp = (pt: Vec3): [number, number] => {
        if (axis === 'axial') {
          return [((pt.x - ox) / spanX) * renderW, ((pt.y - oy) / spanY) * renderH];
        }
        if (axis === 'coronal') {
          return [((pt.x - ox) / spanX) * renderW, (1 - (pt.z - oz) / spanZ) * renderH];
        }
        return [((pt.y - oy) / spanY) * renderW, (1 - (pt.z - oz) / spanZ) * renderH];
      };
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      waypointsMm.forEach((wp, i) => {
        const [px, py] = projectWp(wp);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      waypointsMm.forEach((wp) => {
        const [px, py] = projectWp(wp);
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(px, py, 3.0, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    }

    // Subtle orthogonal reference crosshairs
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
  }, [
    sliceData,
    segOverlayRgba,
    centerlineIntersections,
    showSegOverlay,
    waypointsMm,
    aspect,
    crossU,
    crossV,
    axis,
    compact,
    nx,
    ny,
    nz,
    sx,
    sy,
    sz,
    ox,
    oy,
    oz,
  ]);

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

    if (onAddWaypointMm) {
      onAddWaypointMm({
        x: ox + next[0] * sx,
        y: oy + next[1] * sy,
        z: oz + next[2] * sz,
      });
    }
  };

  return (
    <div
      onWheel={handleWheel}
      className="flex-1 w-full h-full min-w-0 min-h-0 flex flex-col rounded-[var(--radius-control)] bg-[#060d18] border border-white/10 overflow-hidden"
    >
      <div className="h-6 px-2 bg-[#0b1d33] border-b border-white/10 flex items-center justify-between gap-1 font-mono text-[10px] shrink-0">
        <span className={`font-semibold tracking-wider ${markers.accent}`}>{markers.title}</span>
        <span className="text-[#eef3f6] tabular-nums truncate">
          {markers.coord} {index + 1}/{maxIndex + 1}
          <span className="text-[#9db2c6] ml-1">
            ({sliceData.sliceMm >= 0 ? '+' : ''}
            {sliceData.sliceMm.toFixed(0)}mm)
          </span>
        </span>
      </div>

      <div className="relative flex-1 min-h-0 bg-[#060d18] flex items-center justify-center p-0.5 overflow-hidden">
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          title={
            onAddWaypointMm
              ? 'Click to place centerline waypoint & align crosshairs · Scroll to scrub slices'
              : 'Click to reposition 3-plane crosshairs · Scroll wheel to scrub slices'
          }
          style={{ aspectRatio: `${physW} / ${physH}` }}
          className="max-w-full max-h-full w-auto h-auto object-contain cursor-crosshair block"
        />
        <span className="pointer-events-none absolute top-0.5 left-1/2 -translate-x-1/2 cv-hud text-[9.5px] text-[#eef3f6] opacity-80">
          {markers.top}
        </span>
        <span className="pointer-events-none absolute bottom-0.5 left-1/2 -translate-x-1/2 cv-hud text-[9.5px] text-[#eef3f6] opacity-80">
          {markers.bottom}
        </span>
        <span className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 cv-hud text-[9.5px] text-[#eef3f6] opacity-80">
          {markers.left}
        </span>
        <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 cv-hud text-[9.5px] text-[#eef3f6] opacity-80">
          {markers.right}
        </span>
      </div>

      <div className="h-6 px-2 bg-[#0b1d33] border-t border-white/10 flex items-center shrink-0">
        <input
          type="range"
          min={0}
          max={maxIndex}
          step={1}
          value={index}
          onChange={(e) => onChangeSlice(axis, Number(e.target.value))}
          aria-label={`${markers.title} slice index`}
          className="cv-slider w-full"
        />
      </div>
    </div>
  );
};

export const RealCtMprViewer: React.FC<RealCtMprViewerProps> = ({
  cardiacCase,
  volume: externalVolume,
  inlineMprNiiGzBytes,
  ctMprUrl,
  inlineSegMask,
  ctSegMaskUrl,
  label,
  layout = 'horizontal',
  visibleLabels: controlledVisibleLabels,
  onToggleLabel,
  showSegOverlay: controlledShowSeg,
  onToggleSegOverlay,
  segOpacity: controlledOpacity,
  onChangeSegOpacity,
  windowPreset: controlledWindowPreset,
  onChangeWindowPreset,
  hideWindowControls = false,
  waypointsMm,
  onAddWaypointMm,
  onSliceMmChange,
  className = '',
}) => {
  const [loadedVolume, setLoadedVolume] = useState<CardiacCtaVolume | null>(null);
  const [volLoading, setVolLoading] = useState(false);
  const [volError, setVolError] = useState<string | null>(null);

  const [loadedSegMask, setLoadedSegMask] = useState<Uint8Array | null>(null);

  const [localVisibleLabels, setLocalVisibleLabels] = useState<Record<SegLabelId, boolean>>(
    createDefaultVisibleSegLabels
  );
  const [localShowSeg, setLocalShowSeg] = useState(true);
  const [localOpacity, setLocalOpacity] = useState(0.38);
  const [localPreset, setLocalPreset] = useState<CtWindowPreset>('cta');

  const visibleLabels = controlledVisibleLabels ?? localVisibleLabels;
  const showSegOverlay = controlledShowSeg ?? localShowSeg;
  const segOpacity = controlledOpacity ?? localOpacity;
  const windowPreset = controlledWindowPreset ?? localPreset;

  const handleToggleLabel = (id: SegLabelId) => {
    if (onToggleLabel) onToggleLabel(id);
    else setLocalVisibleLabels((prev) => ({ ...prev, [id]: !prev[id] }));
  };
  const handleToggleSeg = () => {
    if (onToggleSegOverlay) onToggleSegOverlay();
    else setLocalShowSeg((v) => !v);
  };
  const handleChangeOpacity = (v: number) => {
    if (onChangeSegOpacity) onChangeSegOpacity(v);
    else setLocalOpacity(v);
  };
  const handleChangePreset = (p: CtWindowPreset) => {
    if (onChangeWindowPreset) onChangeWindowPreset(p);
    else setLocalPreset(p);
  };

  const resolvedUrl = ctMprUrl ?? cardiacCase?.ctMprUrl;
  const resolvedBytes = inlineMprNiiGzBytes ?? cardiacCase?.inlineMprNiiGzBytes;
  const resolvedSegUrl = ctSegMaskUrl ?? cardiacCase?.ctSegMaskUrl;
  const resolvedInlineSeg = inlineSegMask ?? cardiacCase?.inlineSegMask ?? null;

  // Resolve Volume from externalVolume > inlineMprNiiGzBytes > ctMprUrl
  useEffect(() => {
    if (externalVolume) {
      setLoadedVolume(externalVolume);
      setVolLoading(false);
      setVolError(null);
      return;
    }

    let cancelled = false;
    if (resolvedBytes && resolvedBytes.byteLength > 0) {
      setVolLoading(true);
      setVolError(null);
      const ab = new Uint8Array(resolvedBytes).buffer;
      parseNiftiBuffer(ab, 'cloud_segmented_ct.nii.gz')
        .then((vol) => {
          if (!cancelled) {
            setLoadedVolume(vol);
            setVolLoading(false);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setVolError(err instanceof Error ? err.message : 'Unable to parse inline CT NIfTI');
            setVolLoading(false);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    if (!resolvedUrl) {
      setLoadedVolume(null);
      setVolLoading(false);
      setVolError(null);
      return;
    }

    const cached = mprVolumeUrlCache.get(resolvedUrl);
    if (cached) {
      setLoadedVolume(cached);
      setVolLoading(false);
      setVolError(null);
      return;
    }

    setVolLoading(true);
    setVolError(null);
    fetch(resolvedUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status} loading real CT volume`);
        return res.arrayBuffer();
      })
      .then((buf) => parseNiftiBuffer(buf, resolvedUrl))
      .then((vol) => {
        if (!cancelled) {
          mprVolumeUrlCache.set(resolvedUrl, vol);
          setLoadedVolume(vol);
          setVolLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setVolError(err instanceof Error ? err.message : 'Unable to load real CT volume');
          setVolLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [externalVolume, resolvedBytes, resolvedUrl]);

  // Resolve Segmentation Mask from inlineSegMask > ctSegMaskUrl
  useEffect(() => {
    if (resolvedInlineSeg) {
      setLoadedSegMask(resolvedInlineSeg);
      return;
    }
    if (!resolvedSegUrl) {
      setLoadedSegMask(null);
      return;
    }
    let cancelled = false;
    loadRealSegMask(resolvedSegUrl)
      .then((mask) => {
        if (!cancelled) setLoadedSegMask(mask);
      })
      .catch(() => {
        if (!cancelled) setLoadedSegMask(null);
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedInlineSeg, resolvedSegUrl]);

  const activeVolume = externalVolume ?? loadedVolume;
  const activeSegMask = resolvedInlineSeg ?? loadedSegMask;

  const [slices, setSlices] = useState<[number, number, number]>([48, 48, 36]);

  // Reset slices to center whenever volume identity changes
  useEffect(() => {
    if (!activeVolume) return;
    setSlices([
      Math.floor(activeVolume.dims[0] / 2),
      Math.floor(activeVolume.dims[1] / 2),
      Math.floor(activeVolume.dims[2] / 2),
    ]);
  }, [activeVolume]);

  // Emit live DICOM LPS slice planes in mm so linked 3D Heart can draw synchronized slice indicator frames
  useEffect(() => {
    if (!onSliceMmChange) return;
    if (!activeVolume) {
      onSliceMmChange(null);
      return;
    }
    const [ox, oy, oz] = activeVolume.originMm;
    const [sx, sy, sz] = activeVolume.spacingMm;
    onSliceMmChange({
      x: ox + slices[0] * sx,
      y: oy + slices[1] * sy,
      z: oz + slices[2] * sz,
    });
  }, [activeVolume, slices, onSliceMmChange]);

  const hasValidMask = Boolean(
    activeVolume &&
      activeSegMask &&
      activeSegMask.length ===
        activeVolume.dims[0] * activeVolume.dims[1] * activeVolume.dims[2]
  );

  // Detect which labels are actually present in this mask for subtle visual feedback
  const presentLabels = useMemo(() => {
    const present = new Set<number>();
    if (!activeSegMask) return present;
    for (let i = 0; i < activeSegMask.length; i += 3) {
      const v = activeSegMask[i];
      if (v > 0) present.add(v);
    }
    return present;
  }, [activeSegMask]);

  const presetSpec = CT_WINDOW_PRESETS[windowPreset];
  const compactPlanes = layout !== 'horizontal';

  return (
    <div
      className={`cv-well w-full h-full min-w-0 flex flex-col p-1.5 gap-1.5 bg-[#060d18] text-[#eef3f6] border border-line/80 overflow-hidden select-none ${className}`}
    >
      {/* Single-line Segmentation Audit & Windowing Bar (guaranteed high contrast on #060d18 well in Vasa Ice & Midnight!) */}
      {(hasValidMask || !hideWindowControls) && (
        <div className="min-h-[30px] shrink-0 px-2 py-1 rounded-[var(--radius-control)] bg-[#0b1d33] border border-white/10 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 overflow-hidden">
          {hasValidMask ? (
            <div className="flex flex-wrap items-center gap-1 min-w-0 flex-1">
              <button
                type="button"
                onClick={handleToggleSeg}
                title="Toggle AI segmentation overlay & 3D coronary centerline rings"
                className={`h-[22px] px-2 rounded-[var(--radius-control)] border text-[10.5px] font-medium inline-flex items-center gap-1 shrink-0 transition-colors ${
                  showSegOverlay
                    ? 'bg-[#143554] border-[#7fc8e8] text-[#eef3f6]'
                    : 'bg-[#091626] border-white/20 text-[#9db2c6] hover:text-[#eef3f6]'
                }`}
              >
                {showSegOverlay ? <Eye className="w-3 h-3 text-[#7fc8e8]" /> : <EyeOff className="w-3 h-3" />}
                <span>Seg Mask</span>
              </button>

              {showSegOverlay && (
                <label className="hidden sm:flex items-center gap-1.5 text-[10px] font-mono text-[#c8d6e5] shrink-0 px-1">
                  <span className="tabular-nums w-7 text-right">{Math.round(segOpacity * 100)}%</span>
                  <input
                    type="range"
                    min={0.15}
                    max={0.75}
                    step={0.05}
                    value={segOpacity}
                    onChange={(e) => handleChangeOpacity(Number(e.target.value))}
                    aria-label="Segmentation overlay opacity"
                    className="cv-slider w-14"
                  />
                </label>
              )}

              <div className="flex items-center flex-wrap gap-1 min-w-0">
                {COROVIST_SEG_LABELS.map((lbl) => {
                  const active = showSegOverlay && visibleLabels[lbl.id];
                  const hasVoxels = presentLabels.size === 0 || presentLabels.has(lbl.id);
                  return (
                    <button
                      key={lbl.id}
                      type="button"
                      disabled={!showSegOverlay}
                      onClick={() => handleToggleLabel(lbl.id)}
                      title={`${lbl.name} (Label ${lbl.id}) — click to toggle on CT MPR & 3D model`}
                      className={`h-[20px] px-1.5 rounded-[var(--radius-control)] border text-[10px] font-mono inline-flex items-center gap-1 transition-colors shrink-0 ${
                        active
                          ? 'bg-[#122b47] border-[#42668c] text-[#eef3f6] font-medium'
                          : 'bg-[#081322] border-white/10 text-[#9db2c6] hover:text-[#eef3f6]'
                      } ${!hasVoxels ? 'opacity-50' : ''} disabled:opacity-40 disabled:cursor-not-allowed`}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: active ? lbl.color : '#4b637e',
                        }}
                      />
                      <span>{lbl.shortName}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <span className="text-[11px] font-mono text-[#c8d6e5] truncate">
              3-Plane Real Cardiac CT MPR
            </span>
          )}

          {!hideWindowControls && (
            <div className="flex items-center flex-wrap gap-1 shrink-0">
              {(['cta', 'calcium', 'lung'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => handleChangePreset(k)}
                  className={`h-[22px] px-2 rounded-[var(--radius-control)] border text-[10px] font-mono transition-colors ${
                    windowPreset === k
                      ? 'bg-[#143554] border-[#7fc8e8] text-[#eef3f6] font-medium'
                      : 'bg-[#091626] border-white/20 text-[#c8d6e5] hover:text-white hover:bg-[#112844]'
                  }`}
                >
                  {CT_WINDOW_PRESETS[k].shortLabel}
                </button>
              ))}
              {activeVolume && (
                <button
                  type="button"
                  onClick={() =>
                    setSlices([
                      Math.floor(activeVolume.dims[0] / 2),
                      Math.floor(activeVolume.dims[1] / 2),
                      Math.floor(activeVolume.dims[2] / 2),
                    ])
                  }
                  title="Reset 3-plane slices to center"
                  className="h-[22px] px-1.5 rounded-[var(--radius-control)] border bg-[#091626] border-white/20 text-[#c8d6e5] hover:text-white hover:bg-[#112844] inline-flex items-center justify-center transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Main 3-Plane MPR Viewports */}
      {volLoading ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 text-[#d2dde8] rounded-[var(--radius-control)] bg-[#060d18] border border-white/10">
          <Loader2 className="w-5 h-5 animate-spin text-[#7fc8e8]" />
          <span className="text-[12px] font-mono">
            Decoding Real Human Cardiac CT Volume (NIfTI-1)…
          </span>
        </div>
      ) : volError ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-1 text-danger p-4 rounded-[var(--radius-control)] bg-[#0b1d33] border border-white/10">
          <span className="text-[13px] font-semibold">Unable to decode CT volume</span>
          <span className="text-[11px] font-mono text-[#9db2c6]">{volError}</span>
        </div>
      ) : activeVolume ? (
        <>
          {layout === 'split-grid' ? (
            <div className="flex-1 min-h-0 grid grid-cols-2 grid-rows-2 gap-1.5 overflow-hidden">
              <div className="row-span-2 min-w-0 min-h-0 flex">
                <SingleMprPlane
                  volume={activeVolume}
                  segMask={activeSegMask}
                  cardiacCase={cardiacCase}
                  axis="axial"
                  slices={slices}
                  windowWidth={presetSpec.ww}
                  windowCenter={presetSpec.wl}
                  showSegOverlay={showSegOverlay}
                  segOpacity={segOpacity}
                  visibleLabels={visibleLabels}
                  waypointsMm={waypointsMm}
                  onChangeSlice={(ax, nextIdx) =>
                    setSlices(([x, y, z]) =>
                      ax === 'axial' ? [x, y, nextIdx] : ax === 'coronal' ? [x, nextIdx, z] : [nextIdx, y, z]
                    )
                  }
                  onCrosshairPick={setSlices}
                  onAddWaypointMm={onAddWaypointMm}
                  compact
                />
              </div>
              <SingleMprPlane
                volume={activeVolume}
                segMask={activeSegMask}
                cardiacCase={cardiacCase}
                axis="coronal"
                slices={slices}
                windowWidth={presetSpec.ww}
                windowCenter={presetSpec.wl}
                showSegOverlay={showSegOverlay}
                segOpacity={segOpacity}
                visibleLabels={visibleLabels}
                waypointsMm={waypointsMm}
                onChangeSlice={(ax, nextIdx) =>
                  setSlices(([x, y, z]) =>
                    ax === 'axial' ? [x, y, nextIdx] : ax === 'coronal' ? [x, nextIdx, z] : [nextIdx, y, z]
                  )
                }
                onCrosshairPick={setSlices}
                onAddWaypointMm={onAddWaypointMm}
                compact
              />
              <SingleMprPlane
                volume={activeVolume}
                segMask={activeSegMask}
                cardiacCase={cardiacCase}
                axis="sagittal"
                slices={slices}
                windowWidth={presetSpec.ww}
                windowCenter={presetSpec.wl}
                showSegOverlay={showSegOverlay}
                segOpacity={segOpacity}
                visibleLabels={visibleLabels}
                waypointsMm={waypointsMm}
                onChangeSlice={(ax, nextIdx) =>
                  setSlices(([x, y, z]) =>
                    ax === 'axial' ? [x, y, nextIdx] : ax === 'coronal' ? [x, nextIdx, z] : [nextIdx, y, z]
                  )
                }
                onCrosshairPick={setSlices}
                onAddWaypointMm={onAddWaypointMm}
                compact
              />
            </div>
          ) : (
            <div className="flex-1 min-h-0 grid grid-cols-3 gap-1.5 overflow-hidden">
              {(['axial', 'coronal', 'sagittal'] as const).map((axis) => (
                <SingleMprPlane
                  key={axis}
                  volume={activeVolume}
                  segMask={activeSegMask}
                  cardiacCase={cardiacCase}
                  axis={axis}
                  slices={slices}
                  windowWidth={presetSpec.ww}
                  windowCenter={presetSpec.wl}
                  showSegOverlay={showSegOverlay}
                  segOpacity={segOpacity}
                  visibleLabels={visibleLabels}
                  waypointsMm={waypointsMm}
                  onChangeSlice={(ax, nextIdx) =>
                    setSlices(([x, y, z]) =>
                      ax === 'axial'
                        ? [x, y, nextIdx]
                        : ax === 'coronal'
                          ? [x, nextIdx, z]
                          : [nextIdx, y, z]
                    )
                  }
                  onCrosshairPick={setSlices}
                  onAddWaypointMm={onAddWaypointMm}
                  compact={compactPlanes}
                />
              ))}
            </div>
          )}

          {/* Compact Provenance & Centerline Verification Footer */}
          <div className="h-6 shrink-0 px-2 rounded-[var(--radius-control)] bg-[#0b1d33] border border-white/10 flex items-center justify-between gap-2 font-mono text-[10px] text-[#9db2c6] overflow-hidden">
            <span className="truncate text-[#d2dde8]">
              {label ?? cardiacCase?.ctMprLabel ?? cardiacCase?.provenance?.repositoryLabel ?? 'Real Human Cardiac CTA'}
              {' · '}
              {activeVolume.dims.join('×')} ({activeVolume.spacingMm.map((s) => s.toFixed(1)).join('×')} mm)
            </span>
            <span className="shrink-0 text-[#9db2c6] hidden sm:inline">
              {hasValidMask && showSegOverlay
                ? 'Voxel-Exact AI Seg + 3D Artery Rings · DICOM LPS'
                : `${presetSpec.shortLabel} · Scroll/Click Crosshair`}
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
};
