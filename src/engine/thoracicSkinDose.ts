import type { CardiacCArmAngles, ThoracicSkinDoseState } from '../types/coronary';

// ============================================================================
// Thoracic Peak Skin Dose (PSD) & ALARA Radiation Safety Tracker
// 18 x 9 cylindrical chest entrance map covering LAO/RAO [-60..+60°] and
// CRAN/CAUD [-40..+45°]. Models steep-angle AEC path-length penalties
// (Spider LAO +45° CAUD -30° yields ~3.15x higher entrance skin dose than
// RAO -30° CAUD -20°), 7.5 fps fluoro vs 15 fps cine (~9x), FOV zoom, and
// lead shutter collimation.
// ============================================================================

export const THORACIC_PSD_COLS = 18;
export const THORACIC_PSD_ROWS = 9;

const LAO_MIN_DEG = -60;
const LAO_MAX_DEG = 60;
const CRAN_MIN_DEG = -40;
const CRAN_MAX_DEG = 45;

// Baseline entrance air kerma rates at AP (0°, 0°), 20 cm FOV, zero collimation:
const FLUORO_BASE_MGY_PER_SEC = 0.28; // 7.5 fps low-dose cardiac fluoroscopy (~17 mGy/min AP)
const CINE_BASE_MGY_PER_SEC = 2.55; // 15 fps diagnostic cineangiography (~9x fluoro rate)

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function colToLaoRaoDeg(col: number): number {
  return LAO_MIN_DEG + ((col + 0.5) / THORACIC_PSD_COLS) * (LAO_MAX_DEG - LAO_MIN_DEG);
}

function rowToCranCaudDeg(row: number): number {
  return CRAN_MIN_DEG + ((row + 0.5) / THORACIC_PSD_ROWS) * (CRAN_MAX_DEG - CRAN_MIN_DEG);
}

function formatGantryAngle(laoRaoDeg: number, cranCaudDeg: number): string {
  const horiz =
    Math.abs(laoRaoDeg) < 3
      ? 'AP'
      : laoRaoDeg > 0
      ? `LAO ${Math.round(laoRaoDeg)}°`
      : `RAO ${Math.round(Math.abs(laoRaoDeg))}°`;
  const vert =
    Math.abs(cranCaudDeg) < 3
      ? '0°'
      : cranCaudDeg > 0
      ? `CRAN ${Math.round(cranCaudDeg)}°`
      : `CAUD ${Math.round(Math.abs(cranCaudDeg))}°`;
  return `${horiz} ${vert}`;
}

/**
 * Computes steep-angle AEC thoracic attenuation multiplier:
 *   AP (0°, 0°):              ~1.00x
 *   RAO Caud (-30°, -20°):    ~1.30x
 *   RAO Cran (-30°, +25°):    ~1.37x
 *   LAO RCA (+45°, 0°):       ~1.80x
 *   LAO Cran (+40°, +25°):    ~2.25x
 *   Spider (+45°, -30°):      ~4.11x (~3.16x higher than RAO Caudal!)
 */
function computeAngleDoseMultiplier(laoRaoDeg: number, cranCaudDeg: number): number {
  const laoNorm = clamp(laoRaoDeg, LAO_MIN_DEG, LAO_MAX_DEG) / 45;
  const cranNorm = clamp(cranCaudDeg, CRAN_MIN_DEG, CRAN_MAX_DEG) / 35;

  const baseOblique = 1.0 + 0.42 * laoNorm * laoNorm + 0.35 * cranNorm * cranNorm;
  const laoSpinePenalty = laoRaoDeg > 0 ? 0.38 * Math.min(1.4, laoRaoDeg / 45) : 0;

  // Steep LAO + Caudal ("Spider") passes through spine, heart, diaphragm & liver dome
  const spiderSynergy =
    laoRaoDeg > 0 && cranCaudDeg < 0
      ? 2.05 * Math.min(1.4, laoRaoDeg / 45) * Math.min(1.4, -cranCaudDeg / 30)
      : 0;

  const laoCranSynergy =
    laoRaoDeg > 0 && cranCaudDeg > 0
      ? 0.45 * Math.min(1.3, laoRaoDeg / 45) * Math.min(1.3, cranCaudDeg / 25)
      : 0;

  return baseOblique + laoSpinePenalty + spiderSynergy + laoCranSynergy;
}

export function createInitialThoracicSkinDose(): ThoracicSkinDoseState {
  return {
    cols: THORACIC_PSD_COLS,
    rows: THORACIC_PSD_ROWS,
    gridMgy: new Float32Array(THORACIC_PSD_COLS * THORACIC_PSD_ROWS),
    peakSkinDoseMgy: 0,
    hotspotLaoRaoDeg: 0,
    hotspotCranCaudDeg: 0,
    alaraAdvice: null,
  };
}

export function accumulateThoracicSkinDose(
  prev: ThoracicSkinDoseState,
  cArm: CardiacCArmAngles,
  dtSec: number,
  fluoroOn: boolean,
  cineActive: boolean
): ThoracicSkinDoseState {
  if ((!fluoroOn && !cineActive) || !Number.isFinite(dtSec) || dtSec <= 0) {
    return prev;
  }

  const dt = Math.min(dtSec, 2.0);
  const baseRate = cineActive ? CINE_BASE_MGY_PER_SEC : FLUORO_BASE_MGY_PER_SEC;
  const angleMult = computeAngleDoseMultiplier(cArm.laoRaoDeg, cArm.cranCaudDeg);

  // Electronic magnification penalty (smaller FOV = higher detector input dose rate)
  const fovCm = clamp(Number.isFinite(cArm.fovCm) ? cArm.fovCm : 18, 12, 25);
  const fovMult = Math.pow(20 / fovCm, 1.35);

  // Lead shutter collimation shrinks illuminated skin footprint & slightly lowers scatter
  const colX = clamp(Number.isFinite(cArm.collimationX) ? cArm.collimationX : 0, 0, 0.38);
  const colY = clamp(Number.isFinite(cArm.collimationY) ? cArm.collimationY : 0, 0, 0.38);
  const scatterMult = 1 - 0.24 * (colX + colY);

  const centerDoseDeltaMgy = baseRate * angleMult * fovMult * scatterMult * dt;

  // Map gantry angles onto continuous grid coordinates
  const normCol =
    (clamp(cArm.laoRaoDeg, LAO_MIN_DEG, LAO_MAX_DEG) - LAO_MIN_DEG) /
    (LAO_MAX_DEG - LAO_MIN_DEG);
  const normRow =
    (clamp(cArm.cranCaudDeg, CRAN_MIN_DEG, CRAN_MAX_DEG) - CRAN_MIN_DEG) /
    (CRAN_MAX_DEG - CRAN_MIN_DEG);

  const centerColF = normCol * THORACIC_PSD_COLS - 0.5;
  const centerRowF = normRow * THORACIC_PSD_ROWS - 0.5;

  // Illuminated field footprint radius in grid cells (contracts with collimation & smaller FOV)
  const rx = Math.max(0.75, (fovCm / 20) * 1.65 * (1 - colX));
  const ry = Math.max(0.65, (fovCm / 20) * 1.3 * (1 - colY));

  const nextGrid = new Float32Array(prev.gridMgy);

  const minC = Math.max(0, Math.floor(centerColF - rx * 2.0));
  const maxC = Math.min(THORACIC_PSD_COLS - 1, Math.ceil(centerColF + rx * 2.0));
  const minR = Math.max(0, Math.floor(centerRowF - ry * 2.0));
  const maxR = Math.min(THORACIC_PSD_ROWS - 1, Math.ceil(centerRowF + ry * 2.0));

  for (let r = minR; r <= maxR; r++) {
    const dy = (r - centerRowF) / ry;
    const dy2 = dy * dy;
    for (let c = minC; c <= maxC; c++) {
      const dx = (c - centerColF) / rx;
      const dist2 = dx * dx + dy2;
      if (dist2 > 4.2) continue;

      // Super-Gaussian flat-topped beam profile with smooth penumbra
      const weight = Math.exp(-0.65 * dist2 * dist2);
      nextGrid[r * THORACIC_PSD_COLS + c] += centerDoseDeltaMgy * weight;
    }
  }

  // Locate global peak skin dose hotspot across thoracic entrance map
  let peakMgy = 0;
  let bestCol = 0;
  let bestRow = 0;
  for (let r = 0; r < THORACIC_PSD_ROWS; r++) {
    for (let c = 0; c < THORACIC_PSD_COLS; c++) {
      const val = nextGrid[r * THORACIC_PSD_COLS + c];
      if (val > peakMgy) {
        peakMgy = val;
        bestCol = c;
        bestRow = r;
      }
    }
  }

  const hotspotLaoRaoDeg = Math.round(colToLaoRaoDeg(bestCol));
  const hotspotCranCaudDeg = Math.round(rowToCranCaudDeg(bestRow));
  const hotspotLabel = formatGantryAngle(hotspotLaoRaoDeg, hotspotCranCaudDeg);

  let alaraAdvice: string | null = null;
  if (peakMgy >= 2000) {
    alaraAdvice = `ALARA Alert (${Math.round(peakMgy)} mGy at ${hotspotLabel}): Rotate C-arm ≥20° off steep projection, tighten lead collimation, widen FOV, and limit 15 fps cine.`;
  } else if (peakMgy >= 1000) {
    alaraAdvice = `ALARA Advisory (${Math.round(peakMgy)} mGy at ${hotspotLabel}): Consider rotating gantry off hotspot and collimate shutters to spare thoracic skin.`;
  }

  return {
    cols: THORACIC_PSD_COLS,
    rows: THORACIC_PSD_ROWS,
    gridMgy: nextGrid,
    peakSkinDoseMgy: peakMgy,
    hotspotLaoRaoDeg,
    hotspotCranCaudDeg,
    alaraAdvice,
  };
}
