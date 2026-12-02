import React, { useEffect, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { CoronaryComplicationsState, MacLabHemodynamics } from '../types/coronary';

export interface MacLabMonitorProps {
  hemo: MacLabHemodynamics;
  complications: CoronaryComplicationsState;
}

const RHYTHM_LABEL: Record<MacLabHemodynamics['rhythm'], string> = {
  sinus: 'NSR',
  stemi_sinus: 'STEMI',
  pvcs: 'PVCs',
  bradycardia: 'BRADY',
  av_pause: 'AV PAUSE',
};

export const MacLabMonitor: React.FC<MacLabMonitorProps> = ({ hemo, complications }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 680, h: 82 });
  const hemoRef = useRef<MacLabHemodynamics>(hemo);
  hemoRef.current = hemo;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(180, Math.floor(rect.width));
      const h = Math.max(64, Math.floor(rect.height));
      sizeRef.current = { w, h };
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let rafId = 0;

    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          const { w, h } = sizeRef.current;
          ctx.save();
          ctx.scale(dpr, dpr);

          // Deep Vasa Midnight oscilloscope well
          ctx.fillStyle = '#060d18';
          ctx.fillRect(0, 0, w, h);

          const hState = hemoRef.current;
          const n = Math.max(2, hState.stripSamples);
          const head = ((hState.stripHead % n) + n) % n;
          const gapSamples = Math.max(4, Math.round(n * 0.032));

          const ecgTop = 3;
          const ecgH = Math.round(h * 0.36);
          const pressTop = ecgTop + ecgH + 3;
          const pressBottom = h - 4;
          const pressH = Math.max(20, pressBottom - pressTop);
          const leftAxisPad = 24;
          const plotW = Math.max(40, w - leftAxisPad - 6);

          // Subtle horizontal divider between ECG and Pressure tracks
          ctx.strokeStyle = '#152a45';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, pressTop - 2);
          ctx.lineTo(w, pressTop - 2);
          ctx.stroke();

          // Calibrated 0 / 100 / 200 mmHg pressure gridlines
          const yFromMmHg = (mmHg: number) =>
            pressBottom - (Math.max(0, Math.min(210, mmHg)) / 210) * pressH;

          ctx.font = '600 8.5px ui-monospace, SFMono-Regular, monospace';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          for (const lvl of [200, 100, 0]) {
            const y = Math.round(yFromMmHg(lvl)) + 0.5;
            ctx.strokeStyle = lvl === 100 ? '#1b3556' : '#102238';
            ctx.setLineDash(lvl === 100 ? [3, 3] : []);
            ctx.beginPath();
            ctx.moveTo(leftAxisPad, y);
            ctx.lineTo(w - 4, y);
            ctx.stroke();
            ctx.fillStyle = '#6883a0';
            ctx.fillText(String(lvl), leftAxisPad - 3, y);
          }
          ctx.setLineDash([]);

          // Helper: check if sample index falls inside the sweeping erase gap
          const isInGap = (idx: number): boolean => {
            const ahead = (idx - head + n) % n;
            return ahead > 0 && ahead <= gapSamples;
          };

          const xAt = (idx: number) => leftAxisPad + (idx / (n - 1)) * plotW;

          // Shaded green iFR Wave-Free Period band behind pressure traces
          const showPd = hState.wireEqualized || hState.pressureWireDistal;
          if (showPd && hState.wfpStrip.length >= n) {
            ctx.fillStyle = 'rgba(34, 197, 94, 0.13)';
            const stepW = plotW / (n - 1) + 0.8;
            for (let i = 0; i < n; i++) {
              if (!isInGap(i) && hState.wfpStrip[i] > 0) {
                ctx.fillRect(xAt(i), pressTop, stepW, pressH);
              }
            }
          }

          // Trace drawer that breaks cleanly across the sweeping erase bar
          const drawRingTrace = (
            buf: Float32Array,
            color: string,
            lineWidth: number,
            mapY: (val: number) => number
          ) => {
            if (buf.length < n) return;
            ctx.strokeStyle = color;
            ctx.lineWidth = lineWidth;
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.beginPath();
            let penDown = false;
            for (let i = 0; i < n; i++) {
              if (isInGap(i)) {
                penDown = false;
                continue;
              }
              const x = xAt(i);
              const y = mapY(buf[i]);
              if (!penDown) {
                ctx.moveTo(x, y);
                penDown = true;
              } else {
                ctx.lineTo(x, y);
              }
            }
            ctx.stroke();
          };

          // 1. Lead II ECG (#22c55e) — range roughly -0.6..+1.8 mV
          const ecgBaseY = ecgTop + ecgH * 0.68;
          const ecgScale = ecgH * 0.44;
          drawRingTrace(hState.ecgStrip, '#22c55e', 1.5, (v) =>
            Math.max(ecgTop + 2, Math.min(ecgTop + ecgH - 2, ecgBaseY - v * ecgScale))
          );

          // 2. Aortic Pressure Ao (#ef4444)
          drawRingTrace(hState.aoStrip, '#ef4444', 1.65, yFromMmHg);

          // 3. Distal Coronary Pressure Pd (#facc15)
          if (showPd) {
            drawRingTrace(hState.pdStrip, '#facc15', 1.45, yFromMmHg);
          }

          // Subtle sweeping cursor phosphor tip
          const cursorX = xAt(head);
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cursorX, 2);
          ctx.lineTo(cursorX, h - 2);
          ctx.stroke();

          // Top-left track labels
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.font = '600 9px ui-monospace, SFMono-Regular, monospace';
          ctx.fillStyle = '#22c55e';
          ctx.fillText('II', leftAxisPad + 3, ecgTop + 1);
          ctx.fillStyle = '#5f718a';
          ctx.fillText('25 mm/s', leftAxisPad + 18, ecgTop + 1);
          if (hState.stElevationMm >= 0.8) {
            ctx.fillStyle = '#fca5a5';
            ctx.fillText(`ST +${hState.stElevationMm.toFixed(1)}mm`, leftAxisPad + 64, ecgTop + 1);
          }

          ctx.fillStyle = '#ef4444';
          ctx.fillText('Ao', leftAxisPad + 3, pressTop + 1);
          if (showPd) {
            ctx.fillStyle = '#facc15';
            ctx.fillText('Pd', leftAxisPad + 22, pressTop + 1);
            if (hState.wfpActive) {
              ctx.fillStyle = '#4ade80';
              ctx.fillText('WFP', leftAxisPad + 42, pressTop + 1);
            }
          }

          ctx.restore();
        }
      }
      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const showPressureWarn = hemo.pressureStatus !== 'normal';
  const isVent = hemo.pressureStatus === 'ventricularized';
  const hrAbnormal = hemo.heartRateBpm < 52 || hemo.heartRateBpm > 108 || hemo.rhythm === 'av_pause';
  const showPhysiology = hemo.pressureWireDistal;
  const ifrIschemic = hemo.ifrValue <= 0.89;
  const ffrIschemic = hemo.ffrValue <= 0.8;
  const showFfr = showPhysiology && (hemo.hyperemiaActiveSec > 0 || hemo.ffrValue < 0.99);

  return (
    <div className="cv-well h-[82px] shrink-0 border border-line/80 shadow-sm flex items-stretch overflow-hidden select-none">
      {/* Scrolling 60 fps GE Mac-Lab Oscilloscope Strip */}
      <div ref={containerRef} className="relative flex-1 min-w-0 overflow-hidden bg-[#060d18]">
        <canvas ref={canvasRef} className="w-full h-full block" />

        {showPressureWarn && (
          <div
            role="alert"
            className="absolute top-1.5 left-1/2 -translate-x-1/2 max-w-[calc(100%-12px)] px-2.5 py-0.5 rounded-[var(--radius-control)] border border-danger bg-[#3b1116]/95 text-[#fee2e2] text-[10px] xl:text-[10.5px] font-mono font-semibold tracking-wide flex items-center gap-1.5 whitespace-nowrap overflow-hidden cv-alarm shadow-md"
          >
            <AlertTriangle className="w-3 h-3 shrink-0 text-danger" />
            <span className="truncate">
              {isVent
                ? 'VENTRICULARIZED Ao — PULL GUIDE BACK 2–3 mm'
                : 'OSTIAL PRESSURE DAMPING — PULL GUIDE SLIGHTLY BACK'}
            </span>
          </div>
        )}
      </div>

      {/* Right Digital Telemetry Column (deep Vasa Midnight crisp contrast in both Ice & Midnight themes) */}
      <div className="w-[214px] lg:w-[238px] xl:w-[258px] shrink-0 bg-[#0b1d33] border-l border-white/10 px-2.5 py-1 flex flex-col justify-between font-mono tabular-nums overflow-hidden text-[#eef3f6]">
        {/* Row 1: HR + Rhythm + SpO2 */}
        <div className="flex items-center justify-between gap-1.5 leading-none min-w-0">
          <div
            title="Heart rate (beats per minute) and live Lead II ECG rhythm — watch for slowing during Adenosine or RCA wiring"
            className="flex items-baseline gap-1.5 min-w-0 cursor-help"
          >
            <span className="text-[9.5px] text-ink-3 shrink-0">HR</span>
            <span
              className={`text-[13.5px] font-bold shrink-0 ${
                hrAbnormal ? 'text-warn' : 'text-[#4ade80]'
              }`}
            >
              {Math.round(hemo.heartRateBpm)}
            </span>
            <span
              className={`text-[9px] px-1 py-[1px] rounded truncate ${
                hemo.rhythm === 'pvcs' || hemo.rhythm === 'av_pause' || complications.ischemia.active
                  ? 'bg-warn/20 text-warn'
                  : hemo.rhythm === 'stemi_sinus'
                    ? 'bg-danger/20 text-danger'
                    : 'bg-surface-2 text-ink-3'
              }`}
            >
              {RHYTHM_LABEL[hemo.rhythm]}
            </span>
          </div>
          <div
            title="Arterial blood oxygen saturation (SpO₂)"
            className="flex items-baseline gap-1 shrink-0 cursor-help"
          >
            <span className="text-[9px] text-ink-3">SpO₂</span>
            <span className="text-[11px] font-semibold text-info">
              {Math.round(hemo.spo2)}%
            </span>
          </div>
        </div>

        {/* Row 2: Aortic Root Pressure (Ao) */}
        <div
          title="Aortic root pressure (Ao) — watch closely for pressure damping or ventricularization when seating the guide catheter"
          className="flex items-center justify-between gap-1 text-[10.5px] xl:text-[11px] leading-none min-w-0 cursor-help"
        >
          <div className="flex items-center gap-1 min-w-0 truncate">
            <span className="w-1.5 h-1.5 rounded-full bg-[#ef4444] shrink-0" />
            <span className="text-[#f87171] font-semibold shrink-0">Ao</span>
            <span className="text-ink-1 font-semibold whitespace-nowrap">
              {Math.round(hemo.systolicAo)}/{Math.round(hemo.diastolicAo)}
            </span>
            <span className="text-ink-3 text-[9.5px] whitespace-nowrap">
              ({Math.round(hemo.meanAo)})
            </span>
          </div>
          {showPressureWarn && (
            <span className="px-1 py-[1px] rounded border border-danger bg-danger/20 text-danger text-[8.5px] font-bold tracking-wider cv-alarm shrink-0">
              {isVent ? 'VENT' : 'DAMP'}
            </span>
          )}
        </div>

        {/* Row 3: Distal Wire Pressure (Pd) */}
        <div
          title="Distal coronary pressure (Pd) measured by the 0.014″ wire beyond the blockage — press E to equalize"
          className="flex items-center justify-between gap-1 text-[10px] xl:text-[10.5px] leading-none min-w-0 cursor-help"
        >
          <div className="flex items-center gap-1 min-w-0 truncate">
            <span className="w-1.5 h-1.5 rounded-full bg-[#facc15] shrink-0" />
            <span className="text-[#facc15] font-semibold shrink-0">Pd</span>
            {hemo.wireEqualized || hemo.pressureWireDistal ? (
              <>
                <span className="text-ink-1 whitespace-nowrap">
                  {Math.round(hemo.systolicPd)}/{Math.round(hemo.diastolicPd)}
                </span>
                <span className="text-ink-3 text-[9px] whitespace-nowrap">
                  ({Math.round(hemo.meanPd)})
                </span>
              </>
            ) : (
              <span className="text-ink-3 text-[9.5px] truncate">
                <span className="hidden lg:inline">Equalize wire (E)</span>
                <span className="lg:hidden">Eq. (E)</span>
              </span>
            )}
          </div>
          {hemo.wireEqualized && (
            <span
              title="Resting distal-to-aortic pressure ratio (Pd/Pa)"
              className="text-[9px] text-ink-3 shrink-0 whitespace-nowrap"
            >
              Pd/Pa {hemo.pdPaResting.toFixed(2)}
            </span>
          )}
        </div>

        {/* Row 4: Compact Resting iFR & Stress FFR Pills */}
        <div className="grid grid-cols-2 gap-1 min-w-0">
          <div
            title="Instantaneous Wave-Free Ratio (resting pressure drop across narrowing — ≤ 0.89 means significant blockage)"
            className={`min-w-0 px-1.5 py-[1px] rounded border flex items-center justify-between text-[10px] cursor-help ${
              !showPhysiology
                ? 'border-line/70 bg-surface-2/60 text-ink-3'
                : ifrIschemic
                  ? 'border-warn/60 bg-warn/10 text-warn'
                  : 'border-accent/60 bg-accent/10 text-accent'
            }`}
          >
            <span className="text-[9px] opacity-80">iFR</span>
            <span className="font-bold">{showPhysiology ? hemo.ifrValue.toFixed(2) : '—'}</span>
          </div>

          <div
            title="Fractional Flow Reserve with Adenosine maximal flow — ≤ 0.80 treat with stent · > 0.80 safe to defer to medication"
            className={`min-w-0 px-1.5 py-[1px] rounded border flex items-center justify-between text-[10px] cursor-help ${
              !showFfr
                ? 'border-line/70 bg-surface-2/60 text-ink-3'
                : ffrIschemic
                  ? 'border-danger/60 bg-danger/10 text-danger'
                  : 'border-accent/60 bg-accent/10 text-accent'
            }`}
          >
            <span className="text-[9px] opacity-80">
              {hemo.hyperemiaActiveSec > 0 ? 'FFR*' : 'FFR'}
            </span>
            <span className="font-bold">{showFfr ? hemo.ffrValue.toFixed(2) : '—'}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
