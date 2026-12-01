import React, { useEffect, useMemo, useRef } from 'react';
import { Droplets, ScanLine } from 'lucide-react';
import { CardiacCase, CardiacSimulationState } from '../types/coronary';
import { IvusOctFrame, renderIvusOctCrossSection } from '../engine/intravascularImaging';

export interface IvusOctViewerProps {
  mode: 'ivus' | 'oct';
  cardiacCase: CardiacCase;
  simState: CardiacSimulationState;
  pullbackFrac: number;
  onChangePullbackFrac: (next: number) => void;
  onTriggerOctFlush?: () => void;
  className?: string;
}

/**
 * Hospital 40 MHz HD-IVUS & 1310 nm FD-OCT Cross-Section Viewer
 * Renders polar ultrasound / optical coherence tomography cross-sections from
 * `renderIvusOctCrossSection` with pullback scrubbing, live MLA / RVD / Calcium /
 * Stent Expansion readouts, and 1-click Contrast Blood-Clearance Flush for OCT.
 */
export const IvusOctViewer: React.FC<IvusOctViewerProps> = ({
  mode,
  cardiacCase,
  simState,
  pullbackFrac,
  onChangePullbackFrac,
  onTriggerOctFlush,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const frame: IvusOctFrame = useMemo(() => {
    return renderIvusOctCrossSection(
      mode,
      simState.lesion,
      simState.coaxial.deployedStent,
      pullbackFrac,
      simState.contrast.octFlushActiveSec
    );
  }, [
    mode,
    simState.lesion,
    simState.coaxial.deployedStent,
    pullbackFrac,
    simState.contrast.octFlushActiveSec,
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== frame.width || canvas.height !== frame.height) {
      canvas.width = frame.width;
      canvas.height = frame.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const imgData = new ImageData(
      new Uint8ClampedArray(frame.rgba),
      frame.width,
      frame.height
    );
    ctx.putImageData(imgData, 0, 0);

    // Subtle hospital calibrated 1 mm grid crosshairs & circular border ring
    const cx = frame.width * 0.5;
    const cy = frame.height * 0.5;
    const maxR = frame.width * 0.48;
    ctx.save();
    ctx.strokeStyle = mode === 'oct' ? 'rgba(245, 206, 122, 0.20)' : 'rgba(148, 176, 206, 0.22)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(cx - maxR, cy);
    ctx.lineTo(cx + maxR, cy);
    ctx.moveTo(cx, cy - maxR);
    ctx.lineTo(cx, cy + maxR);
    ctx.stroke();

    // Crisp outer ring border
    ctx.strokeStyle = mode === 'oct' ? 'rgba(217, 155, 38, 0.45)' : 'rgba(82, 153, 211, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }, [frame, mode]);

  const hasStent = Boolean(simState.coaxial.deployedStent?.present);
  const flushSec = simState.contrast.octFlushActiveSec;
  const pullbackLabel =
    pullbackFrac < 0.25 ? 'Proximal Ref' : pullbackFrac > 0.75 ? 'Distal Ref' : 'Lesion MLA';
  const positionMm = (pullbackFrac * Math.max(12, simState.lesion.lengthMm + 8)).toFixed(1);

  return (
    <div
      className={`flex flex-col w-full h-full bg-[#090c10] rounded-md border border-[#252f3f] overflow-hidden select-none ${className}`}
    >
      {/* Top Modality Header */}
      <div className="flex items-center justify-between px-2.5 py-1.5 bg-[#11161f] border-b border-[#252f3f]">
        <div className="flex items-center gap-1.5">
          <ScanLine
            className={`w-3.5 h-3.5 ${mode === 'oct' ? 'text-[#d99b26]' : 'text-[#5299d3]'}`}
          />
          <span className="font-mono text-[10.5px] font-semibold tracking-wider text-[#e6ebf1]">
            {mode === 'oct' ? 'FD-OCT 1310 nm' : 'HD-IVUS 40 MHz'}
          </span>
          <span className="font-mono text-[9.5px] text-[#8899ae]">
            {cardiacCase.targetVesselLabel}
          </span>
        </div>

        {mode === 'oct' && onTriggerOctFlush && (
          <button
            type="button"
            onClick={onTriggerOctFlush}
            className={`hosp-btn px-2 py-0.5 text-[10px] font-mono ${
              flushSec > 0 ? 'hosp-btn-xray' : 'hosp-btn-primary'
            }`}
            title="Inject contrast flush to clear RBC blood swirl for crisp OCT optics"
          >
            <Droplets className="w-3 h-3" />
            {flushSec > 0 ? `Flushing ${flushSec.toFixed(1)}s` : 'Flush Contrast (OCT)'}
          </button>
        )}
      </div>

      {/* Polar Cross-Section Display */}
      <div className="relative flex-1 min-h-[160px] flex items-center justify-center bg-[#06080c] p-2 overflow-hidden">
        <canvas
          ref={canvasRef}
          className="max-w-full max-h-full aspect-square rounded-full shadow-inner"
        />

        {/* OCT Un-flushed Blood Swirl Prompt */}
        {mode === 'oct' && !frame.bloodCleared && (
          <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded border border-[#d99b26]/80 bg-[#2b210e]/90 font-mono text-[9.5px] text-[#f5ce7a] whitespace-nowrap">
            Blood Swirl Haze — Press Flush Contrast (OCT) or Inject (C)
          </div>
        )}

        {/* Top-Right Pullback Position Badge */}
        <div className="pointer-events-none absolute top-2 right-2 px-1.5 py-0.5 rounded border border-[#263142] bg-[#11161f]/90 font-mono text-[9px] text-[#b4c2d4] tabular-nums">
          {pullbackLabel} · {positionMm} mm
        </div>
      </div>

      {/* Pullback Scrubber Bar */}
      <div className="px-2.5 py-1.5 bg-[#0e131b] border-t border-[#252f3f]">
        <div className="flex items-center justify-between text-[9px] font-mono text-[#7c8fa8] mb-1">
          <span>Proximal</span>
          <span className="text-[#c5d2e3] font-semibold">PULLBACK</span>
          <span>Distal</span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.02}
          value={pullbackFrac}
          onChange={(e) => onChangePullbackFrac(parseFloat(e.target.value))}
          aria-label="Intravascular imaging pullback position"
          className="w-full h-1.5 accent-[#468ad4] cursor-pointer"
        />
      </div>

      {/* Live Calibrated Measurements Grid */}
      <div className="grid grid-cols-3 gap-1 px-2.5 py-1.5 bg-[#0b1017] border-t border-[#243041] font-mono">
        <div className="px-1.5 py-1 rounded bg-[#11161f] border border-[#243041]">
          <div className="text-[8px] uppercase text-[#6b7d96]">MLA / Lumen</div>
          <div className="text-[11px] font-semibold text-[#e6ebf1] tabular-nums">
            {frame.mlaMm2.toFixed(1)} mm² · {frame.lumenDiameterMm.toFixed(1)}
          </div>
        </div>

        <div className="px-1.5 py-1 rounded bg-[#11161f] border border-[#243041]">
          <div className="text-[8px] uppercase text-[#6b7d96]">RVD / Ca++ Arc</div>
          <div className="text-[11px] font-semibold tabular-nums text-[#d7e0ec]">
            {frame.referenceDiameterMm.toFixed(1)} mm ·{' '}
            <span className={frame.calciumArcDeg >= 180 ? 'text-[#f5ce7a]' : 'text-[#9bb0ca]'}>
              {Math.round(frame.calciumArcDeg)}°
            </span>
          </div>
        </div>

        <div className="px-1.5 py-1 rounded bg-[#11161f] border border-[#243041]">
          <div className="text-[8px] uppercase text-[#6b7d96]">
            {hasStent ? 'Exp / Malapp' : 'Status'}
          </div>
          <div
            className={`text-[11px] font-semibold tabular-nums ${
              !hasStent
                ? 'text-[#8899ae]'
                : frame.expansionPct >= 88 && frame.malappositionMm <= 0.1
                ? 'text-[#8ee5be]'
                : 'text-[#f5ce7a]'
            }`}
          >
            {hasStent
              ? `${Math.round(frame.expansionPct)}% · ${frame.malappositionMm.toFixed(2)}`
              : 'Pre-Stent'}
          </div>
        </div>
      </div>

      {/* Single-Line Clinical Interpretation */}
      <div className="px-2.5 py-1 bg-[#11161f] border-t border-[#243041] font-mono text-[9.5px] text-[#9bb0ca] truncate">
        {frame.summaryText}
      </div>
    </div>
  );
};
