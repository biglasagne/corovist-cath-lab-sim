import React, { useEffect, useRef } from 'react';
import { Camera, CheckCircle2, Crosshair, AlertTriangle } from 'lucide-react';
import { CardiacCase, CardiacSimulationState } from '../types/coronary';

export interface StentBoostViewerProps {
  cardiacCase: CardiacCase;
  simState: CardiacSimulationState;
  onCaptureSnapshot?: (dataUrl: string) => void;
  className?: string;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Philips StentBoost Live / Siemens CLEARstent Live 3× motion-compensated stent
 * enhancer locking directly onto the twin radiopaque Pt-Ir balloon markers
 * (`markerProxPos` / `markerDistPos`) on the beating heart.
 */
export const StentBoostViewer: React.FC<StentBoostViewerProps> = ({
  cardiacCase,
  simState,
  onCaptureSnapshot,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef(simState);
  simRef.current = simState;

  const { devices, indeflator, deployedStent } = simState.coaxial;
  const activeBalloonDev =
    (indeflator.connectedDevice && devices[indeflator.connectedDevice]?.inserted
      ? devices[indeflator.connectedDevice]
      : null) ??
    (devices.nc_balloon.inserted
      ? devices.nc_balloon
      : devices.stent.inserted
      ? devices.stent
      : devices.balloon.inserted
      ? devices.balloon
      : null);

  const hasMarkersLocked = Boolean(
    activeBalloonDev &&
      activeBalloonDev.inserted &&
      (activeBalloonDev.markerProxPos || activeBalloonDev.curvePoints.length >= 6)
  );
  const hasStent = Boolean(deployedStent?.present || (devices.stent.inserted && hasMarkersLocked));
  const expansionPct = deployedStent?.present
    ? Math.round(deployedStent.expansionPct)
    : simState.lesion.stented
    ? Math.round(simState.lesion.stentExpansionPct)
    : 0;
  const malappositionMm = deployedStent?.present
    ? deployedStent.malappositionMm
    : simState.lesion.stentMalappositionMm;
  const calcArc = simState.lesion.calcificationArcDeg;
  const calcFractured = Boolean(deployedStent?.calciumFractured || simState.lesion.calciumFractured);
  const isCalcific = calcArc >= 160;
  const isUnderExpanded = Boolean(deployedStent?.present && expansionPct < 84);
  const isOptimal = Boolean(deployedStent?.present && expansionPct >= 88 && malappositionMm <= 0.1);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let rafId = 0;
    let frameTick = 0;

    const draw = () => {
      rafId = window.requestAnimationFrame(draw);
      frameTick++;

      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(220, Math.round(rect.width));
      const cssH = Math.max(180, Math.round(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const sim = simRef.current;
      const { devices: devs, indeflator: ind, deployedStent: stent } = sim.coaxial;
      const bDev =
        (ind.connectedDevice && devs[ind.connectedDevice]?.inserted
          ? devs[ind.connectedDevice]
          : null) ??
        (devs.nc_balloon.inserted
          ? devs.nc_balloon
          : devs.stent.inserted
          ? devs.stent
          : devs.balloon.inserted
          ? devs.balloon
          : null);
      const locked = Boolean(bDev && bDev.inserted && (bDev.markerProxPos || bDev.curvePoints.length >= 6));
      const stentVisible = Boolean(stent?.present || (devs.stent.inserted && locked));

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1. Temporally averaged motion-compensated StentBoost background (moving ribs blurred out!)
      const bg = ctx.createRadialGradient(
        cssW * 0.5,
        cssH * 0.5,
        Math.min(cssW, cssH) * 0.08,
        cssW * 0.5,
        cssH * 0.5,
        Math.max(cssW, cssH) * 0.68
      );
      bg.addColorStop(0, '#aeb6bf');
      bg.addColorStop(0.62, '#929ba5');
      bg.addColorStop(1, '#68717b');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cssW, cssH);

      // Motion-smeared blurred rib & cardiac background streaks (signature temporal-average artifact)
      const phaseShift = Math.sin(sim.kinematics.cardiacPhase * Math.PI * 2) * 3.5;
      ctx.save();
      ctx.strokeStyle = 'rgba(52, 60, 68, 0.14)';
      ctx.lineWidth = 22;
      for (let i = -1; i <= 2; i++) {
        const y0 = cssH * (0.22 + i * 0.24) + phaseShift;
        ctx.beginPath();
        ctx.moveTo(-20, y0 - 18);
        ctx.quadraticCurveTo(cssW * 0.5, y0 + 16, cssW + 20, y0 - 10);
        ctx.stroke();
      }
      ctx.restore();

      // Subtle high-pass StentBoost fine sensor grain (stable & fine from 25-frame temporal average)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
      for (let i = 0; i < 65; i++) {
        const gx = ((i * 73 + frameTick * 17) % cssW);
        const gy = ((i * 41 + frameTick * 29) % cssH);
        ctx.fillRect(gx, gy, 1.5, 1.5);
      }

      const cy = cssH * 0.5;
      const stentLenMm = stent?.present ? stent.lengthMm : bDev?.lengthMm ?? sim.lesion.lengthMm;
      // 3x optical magnification: ~8.5..11 px per mm
      const pxPerMm = clamp((cssW * 0.62) / Math.max(14, stentLenMm), 6.5, 11.5);
      const halfSpanPx = Math.min(cssW * 0.34, stentLenMm * 0.5 * pxPerMm);
      const xProx = cssW * 0.5 - halfSpanPx;
      const xDist = cssW * 0.5 + halfSpanPx;

      // Subtle micro-jitter (< 0.5 px) showing active live marker registration lock
      const jitterY = locked ? Math.sin(sim.kinematics.cardiacPhase * Math.PI * 4) * 0.45 : 0;

      // 2. Reference vessel lumen guide rails (subtle dashed calipers)
      const refR = (sim.lesion.referenceDiameterMm * 0.5) * pxPerMm;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(25, 34, 46, 0.32)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xProx - 24, cy + jitterY - refR);
      ctx.lineTo(xDist + 24, cy + jitterY - refR);
      ctx.moveTo(xProx - 24, cy + jitterY + refR);
      ctx.lineTo(xDist + 24, cy + jitterY + refR);
      ctx.stroke();
      ctx.restore();

      // 3. Calcific Plaque Shoulder Nodules (visibly indenting wall before fracture; cracked open after!)
      if (sim.lesion.calcificationArcDeg >= 160) {
        const fractured = Boolean(stent?.calciumFractured || sim.lesion.calciumFractured);
        const noduleDepth = fractured ? refR * 0.14 : refR * 0.44;
        const calcAlpha = fractured ? 0.28 : 0.52;
        ctx.save();
        ctx.fillStyle = `rgba(34, 40, 48, ${calcAlpha})`;
        for (const side of [-1, 1]) {
          ctx.beginPath();
          ctx.ellipse(
            cssW * 0.5,
            cy + jitterY + side * (refR + (fractured ? 5 : -noduleDepth * 0.35)),
            halfSpanPx * 0.38,
            Math.max(4, noduleDepth * 0.72),
            0,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
        // Subtle fracture fissure lines when calcium cracked by high-pressure NC balloon
        if (fractured) {
          ctx.strokeStyle = 'rgba(220, 232, 245, 0.55)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(cssW * 0.5 - 3, cy + jitterY - refR - 9);
          ctx.lineTo(cssW * 0.5 + 2, cy + jitterY - refR - 1);
          ctx.moveTo(cssW * 0.5 + 3, cy + jitterY + refR + 9);
          ctx.lineTo(cssW * 0.5 - 2, cy + jitterY + refR + 1);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4. Center 0.014" Guidewire locked sharply along axis
      if (devs.wire.inserted) {
        ctx.save();
        ctx.strokeStyle = '#090c10';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(14, cy + jitterY);
        ctx.lineTo(cssW - 14, cy + jitterY);
        ctx.stroke();
        ctx.restore();
      }

      // 5. Inflating Contrast-Filled Balloon (if Indeflator > 0.5 ATM)
      if (locked && ind.pressureAtm > 0.5) {
        const bRadPx = Math.max(4, (ind.inflatedDiameterMm * 0.5) * pxPerMm);
        const db = clamp(ind.dogBoning, 0, 1);
        const steps = 28;
        ctx.save();
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const f = i / steps;
          const x = xProx + (xDist - xProx) * f;
          const shoulder = Math.min(1, Math.sin(f * Math.PI) * 3.5);
          const waist = db * 0.44 * Math.exp(-Math.pow((f - 0.5) / 0.19, 2));
          const flare = db * 0.12 * Math.pow(Math.sin(f * Math.PI * 2), 2);
          const r = bRadPx * shoulder * clamp(1 - waist + flare, 0.4, 1.18);
          if (i === 0) ctx.moveTo(x, cy + jitterY - r);
          else ctx.lineTo(x, cy + jitterY - r);
        }
        for (let i = steps; i >= 0; i--) {
          const f = i / steps;
          const x = xProx + (xDist - xProx) * f;
          const shoulder = Math.min(1, Math.sin(f * Math.PI) * 3.5);
          const waist = db * 0.44 * Math.exp(-Math.pow((f - 0.5) / 0.19, 2));
          const flare = db * 0.12 * Math.pow(Math.sin(f * Math.PI * 2), 2);
          const r = bRadPx * shoulder * clamp(1 - waist + flare, 0.4, 1.18);
          ctx.lineTo(x, cy + jitterY + r);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(42, 50, 60, 0.36)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(20, 26, 34, 0.55)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      }

      // 6. Enhanced 3× Metallic DES Stent Diamond-Cell Lattice (with Philips unsharp halo!)
      if (stentVisible) {
        const expPct = stent?.present ? stent.expansionPct : 42;
        const nomR = ((stent?.nominalDiameterMm ?? sim.lesion.referenceDiameterMm) * 0.5) * pxPerMm;
        const fractured = Boolean(stent?.calciumFractured || sim.lesion.calciumFractured);
        const waistSeverity =
          stent?.present && !fractured && expPct < 86
            ? clamp((96 - expPct) / 36, 0.12, 0.52)
            : stent?.present
            ? 0.02
            : 0.45;
        const scaleR = stent?.present ? Math.sqrt(clamp(expPct / 100, 0.45, 1.08)) : 0.48;

        const cols = 12;
        const rows = 4;
        const radiusAt = (f: number): number => {
          const pinch = waistSeverity * Math.exp(-Math.pow((f - 0.5) / 0.22, 2));
          const barrel = stent?.present ? clamp(1 - pinch, 0.45, 1.04) : 0.92;
          return nomR * scaleR * barrel;
        };

        // Pass A: subtle bright unsharp-mask contrast halo behind struts (classic StentBoost look!)
        // Pass B: razor-sharp high-contrast dark metallic CoCr stent struts
        const drawLattice = (stroke: string, width: number) => {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = width;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          for (let c = 0; c < cols; c++) {
            const f0 = c / cols;
            const f1 = (c + 1) / cols;
            const x0 = xProx + (xDist - xProx) * f0;
            const x1 = xProx + (xDist - xProx) * f1;
            const r0 = radiusAt(f0);
            const r1 = radiusAt(f1);

            // Top and bottom longitudinal rail envelopes
            ctx.moveTo(x0, cy + jitterY - r0);
            ctx.lineTo(x1, cy + jitterY - r1);
            ctx.moveTo(x0, cy + jitterY + r0);
            ctx.lineTo(x1, cy + jitterY + r1);

            // Crowned diamond sinusoidal strut cells across cylinder depth
            for (let k = 0; k < rows; k++) {
              const a0 = -1 + (2 * k) / rows;
              const a1 = -1 + (2 * (k + 1)) / rows;
              const y0a = cy + jitterY + a0 * r0;
              const y0b = cy + jitterY + a1 * r0;
              const y1a = cy + jitterY + a0 * r1;
              const y1b = cy + jitterY + a1 * r1;
              ctx.moveTo(x0, y0a);
              ctx.lineTo(x1, y1b);
              ctx.moveTo(x0, y0b);
              ctx.lineTo(x1, y1a);
            }
          }
          ctx.stroke();
        };

        ctx.save();
        drawLattice('rgba(235, 242, 250, 0.48)', 2.8);
        drawLattice('#0b0f15', 1.45);

        // Live minimum-lumen waist caliper right at center of stent
        if (stent?.present) {
          const midR = radiusAt(0.5);
          const minDiaMm = (stent.currentDiameterMm * (1 - waistSeverity * 0.42)).toFixed(2);
          ctx.strokeStyle = expPct < 84 ? '#d99b26' : '#2d936c';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(cssW * 0.5, cy + jitterY - midR);
          ctx.lineTo(cssW * 0.5, cy + jitterY + midR);
          ctx.moveTo(cssW * 0.5 - 5, cy + jitterY - midR);
          ctx.lineTo(cssW * 0.5 + 5, cy + jitterY - midR);
          ctx.moveTo(cssW * 0.5 - 5, cy + jitterY + midR);
          ctx.lineTo(cssW * 0.5 + 5, cy + jitterY + midR);
          ctx.stroke();

          ctx.fillStyle = '#0b1017';
          ctx.fillRect(cssW * 0.5 - 32, cy + jitterY + midR + 7, 64, 15);
          ctx.strokeStyle = expPct < 84 ? '#d99b26' : '#2d936c';
          ctx.lineWidth = 1;
          ctx.strokeRect(cssW * 0.5 - 32, cy + jitterY + midR + 7, 64, 15);
          ctx.fillStyle = expPct < 84 ? '#f5ce7a' : '#8ee5be';
          ctx.font = '600 9.5px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(`Ø ${minDiaMm} mm`, cssW * 0.5, cy + jitterY + midR + 18);
        }
        ctx.restore();
      }

      // 7. Twin Pitch-Black Pt-Ir Balloon Markers + Active Green/Amber Registration Crosshairs
      const drawMarkerLock = (mx: number, label: string) => {
        ctx.save();
        // Pitch-black Pt-Ir marker band
        ctx.fillStyle = '#04060a';
        ctx.fillRect(mx - 3, cy + jitterY - 4.5, 6, 9);
        // Registration lock reticle
        ctx.strokeStyle = locked ? 'rgba(45, 147, 108, 0.92)' : 'rgba(217, 155, 38, 0.75)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(mx, cy + jitterY, 10, 0, Math.PI * 2);
        ctx.moveTo(mx - 14, cy + jitterY);
        ctx.lineTo(mx - 6, cy + jitterY);
        ctx.moveTo(mx + 6, cy + jitterY);
        ctx.lineTo(mx + 14, cy + jitterY);
        ctx.stroke();
        ctx.fillStyle = '#0b1017';
        ctx.fillRect(mx - 18, cy + jitterY - 27, 36, 12);
        ctx.fillStyle = locked ? '#8ee5be' : '#f5ce7a';
        ctx.font = '600 8.5px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(label, mx, cy + jitterY - 18);
        ctx.restore();
      };

      if (locked || stentVisible) {
        drawMarkerLock(xProx, 'M1 PRX');
        drawMarkerLock(xDist, 'M2 DST');
      }

      ctx.restore();
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [cardiacCase.id]);

  const handleCapture = () => {
    if (!onCaptureSnapshot || !canvasRef.current) return;
    try {
      onCaptureSnapshot(canvasRef.current.toDataURL('image/jpeg', 0.85));
    } catch {
      // Ignore
    }
  };

  return (
    <div
      className={`flex flex-col w-full h-full bg-[#090c10] rounded-md border border-[#252f3f] overflow-hidden select-none ${className}`}
    >
      {/* Header Strip */}
      <div className="flex items-center justify-between px-2.5 py-1.5 bg-[#11161f] border-b border-[#252f3f]">
        <div className="flex items-center gap-1.5">
          <Crosshair
            className={`w-3.5 h-3.5 ${hasMarkersLocked ? 'text-[#2d936c]' : 'text-[#6b7d96]'}`}
          />
          <span className="font-mono text-[10.5px] font-semibold tracking-wider text-[#e6ebf1]">
            STENTBOOST LIVE
          </span>
          <span className="font-mono text-[9.5px] text-[#8899ae]">3× MARKER LOCK</span>
        </div>
        {onCaptureSnapshot && (
          <button
            type="button"
            onClick={handleCapture}
            className="hosp-btn px-2 py-0.5 text-[10px] font-mono"
            title="Save StentBoost frame to procedure report"
          >
            <Camera className="w-3 h-3" />
            Save
          </button>
        )}
      </div>

      {/* Motion-Compensated 3× Canvas */}
      <div className="relative flex-1 min-h-[160px]">
        <canvas ref={canvasRef} className="block w-full h-full" />

        {/* Standby Overlay when no balloon or stent is across lesion */}
        {!hasMarkersLocked && !hasStent && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
            <div className="px-3 py-2 rounded border border-[#2c384b] bg-[#11161f]/90 text-center max-w-[260px]">
              <div className="font-mono text-[10.5px] font-semibold text-[#e2e8f0] mb-0.5">
                Awaiting Twin Balloon Markers
              </div>
              <div className="text-[11px] text-[#94a3b8] leading-snug">
                Advance Pre-Dil Balloon, DES Stent, or NC Balloon across the lesion to engage
                marker-locked 3× stent enhancement.
              </div>
            </div>
          </div>
        )}

        {/* Top-Right Status Pill */}
        {deployedStent?.present && (
          <div className="pointer-events-none absolute top-2 right-2">
            {isOptimal ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#2d936c] bg-[#113429]/95 text-[#8ee5be] font-mono text-[9.5px] font-semibold">
                <CheckCircle2 className="w-3 h-3" />
                OPTIMAL EXPANSION
              </span>
            ) : isUnderExpanded ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#d99b26] bg-[#2b210e]/95 text-[#f5ce7a] font-mono text-[9.5px] font-semibold">
                <AlertTriangle className="w-3 h-3" />
                UNDER-EXPANDED · NC POST-DIL
              </span>
            ) : null}
          </div>
        )}
      </div>

      {/* Bottom Calibrated Measurements Footer */}
      <div className="grid grid-cols-3 gap-1.5 px-2.5 py-2 bg-[#0e131b] border-t border-[#252f3f] font-mono">
        <div className="px-2 py-1 rounded bg-[#11161f] border border-[#243041]">
          <div className="text-[8.5px] uppercase tracking-wider text-[#6b7d96]">Expansion</div>
          <div
            className={`text-[13px] font-semibold tabular-nums ${
              !deployedStent?.present
                ? 'text-[#64748b]'
                : expansionPct >= 88
                ? 'text-[#8ee5be]'
                : expansionPct >= 80
                ? 'text-[#e2e8f0]'
                : 'text-[#f5ce7a]'
            }`}
          >
            {deployedStent?.present ? `${expansionPct}%` : '—'}
          </div>
        </div>

        <div className="px-2 py-1 rounded bg-[#11161f] border border-[#243041]">
          <div className="text-[8.5px] uppercase tracking-wider text-[#6b7d96]">Malapposition</div>
          <div
            className={`text-[13px] font-semibold tabular-nums ${
              !deployedStent?.present
                ? 'text-[#64748b]'
                : malappositionMm <= 0.08
                ? 'text-[#8ee5be]'
                : 'text-[#f5ce7a]'
            }`}
          >
            {deployedStent?.present ? `${malappositionMm.toFixed(2)} mm` : '—'}
          </div>
        </div>

        <div className="px-2 py-1 rounded bg-[#11161f] border border-[#243041]">
          <div className="text-[8.5px] uppercase tracking-wider text-[#6b7d96]">Calcium</div>
          <div
            className={`text-[11px] font-semibold leading-tight mt-0.5 ${
              calcFractured
                ? 'text-[#8ee5be]'
                : isCalcific
                ? 'text-[#f5ce7a]'
                : 'text-[#9bb0ca]'
            }`}
          >
            {calcFractured ? 'Fractured ✓' : isCalcific ? `${Math.round(calcArc)}° Intact` : `${Math.round(calcArc)}° Mild`}
          </div>
        </div>
      </div>
    </div>
  );
};
