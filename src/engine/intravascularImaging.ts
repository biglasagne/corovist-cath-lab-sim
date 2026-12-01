import type { CoronaryLesionState, DeployedStentState } from '../types/coronary';

// ============================================================================
// Polar 40 MHz HD-IVUS & 1310 nm FD-OCT Intravascular Cross-Section Renderer
// Renders crisp 224x224 analytical ultrasound & optical coherence tomography
// slices with calcific shadows, trilaminar arterial wall, lipid/thrombus,
// OCT contrast blood-clearance gating, and stent strut malapposition physics.
// ============================================================================

export interface IvusOctFrame {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  lumenDiameterMm: number;
  mlaMm2: number;
  referenceDiameterMm: number;
  stentAreaMm2: number;
  expansionPct: number;
  calciumArcDeg: number;
  malappositionMm: number;
  bloodCleared: boolean;
  summaryText: string;
}

const FRAME_SIZE = 224;
const HALF_SIZE = FRAME_SIZE * 0.5;
const TWO_PI = Math.PI * 2;
const GUIDEWIRE_ANGLE_RAD = 2.22; // ~127 deg clock-face position
const CALC_CENTER_ANGLE_RAD = -0.55; // eccentric anterior-lateral calcific arc center
const STRUT_COUNT = 12;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function wrapAngleDiff(a: number, b: number): number {
  let d = (a - b) % TWO_PI;
  if (d > Math.PI) d -= TWO_PI;
  if (d < -Math.PI) d += TWO_PI;
  return d;
}

/** Deterministic spatial speckle hash in [0, 1] */
function speckleNoise(x: number, y: number, seed: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

/** Warm sepia-gold LUT matching 1310 nm FD-OCT clinical consoles */
function writeOctPixel(buf: Uint8ClampedArray, offset: number, val: number): void {
  const v = clamp(val, 0, 1);
  let r: number;
  let g: number;
  let b: number;
  if (v < 0.28) {
    const t = v / 0.28;
    r = 9 + t * 76;
    g = 5 + t * 30;
    b = 3 + t * 8;
  } else if (v < 0.62) {
    const t = (v - 0.28) / 0.34;
    r = 85 + t * 116;
    g = 35 + t * 74;
    b = 11 + t * 18;
  } else if (v < 0.86) {
    const t = (v - 0.62) / 0.24;
    r = 201 + t * 44;
    g = 109 + t * 78;
    b = 29 + t * 52;
  } else {
    const t = (v - 0.86) / 0.14;
    r = 245 + t * 10;
    g = 187 + t * 63;
    b = 81 + t * 144;
  }
  buf[offset] = Math.round(clamp(r, 0, 255));
  buf[offset + 1] = Math.round(clamp(g, 0, 255));
  buf[offset + 2] = Math.round(clamp(b, 0, 255));
  buf[offset + 3] = 255;
}

/** High-contrast 40 MHz HD-IVUS ultrasound grayscale LUT */
function writeIvusPixel(buf: Uint8ClampedArray, offset: number, val: number): void {
  const v = clamp(val, 0, 1);
  // Subtle clinical gamma curve so hypoechoic media stays clearly legible
  const gamma = Math.pow(v, 0.92) * 255;
  buf[offset] = Math.round(clamp(gamma * 0.95, 0, 255));
  buf[offset + 1] = Math.round(clamp(gamma * 0.98, 0, 255));
  buf[offset + 2] = Math.round(clamp(gamma * 1.02, 0, 255));
  buf[offset + 3] = 255;
}

export function renderIvusOctCrossSection(
  mode: 'ivus' | 'oct',
  lesion: CoronaryLesionState,
  deployedStent: DeployedStentState | null,
  pullbackFrac: number,
  octFlushActiveSec: number
): IvusOctFrame {
  const rgba = new Uint8ClampedArray(FRAME_SIZE * FRAME_SIZE * 4);
  const pb = clamp(Number.isFinite(pullbackFrac) ? pullbackFrac : 0.5, 0, 1);
  const flushSec = Number.isFinite(octFlushActiveSec) ? octFlushActiveSec : 0;
  const bloodCleared = mode === 'ivus' ? true : flushSec > 0;

  // Axial plaque envelope along lesion window (0.5 = MLA throat; 0 & 1 = reference shoulders)
  const u = (pb - 0.5) * 2; // -1..+1
  const lesionWeight = 0.1 + 0.9 * (0.5 * (1 + Math.cos(Math.PI * u)));

  const referenceDiameterMm = Math.max(1.8, lesion.referenceDiameterMm || 3.0);
  const refRadiusMm = referenceDiameterMm * 0.5;
  const hasStent = Boolean(deployedStent?.present);

  // Stent & lumen radii at this cross-section
  const expansionPct = hasStent
    ? clamp(deployedStent!.expansionPct || lesion.stentExpansionPct, 40, 108)
    : 0;
  const malappositionMm = hasStent
    ? clamp(
        Number.isFinite(deployedStent!.malappositionMm)
          ? deployedStent!.malappositionMm
          : lesion.stentMalappositionMm,
        0,
        0.9
      )
    : 0;

  const stentMeanRadiusMm = hasStent
    ? refRadiusMm * Math.sqrt(expansionPct / 100) * (1 - 0.04 * (1 - lesionWeight))
    : 0;

  const baseDsFrac = clamp(lesion.percentDiameterStenosis / 100, 0, 0.95);
  const localDsFrac = baseDsFrac * lesionWeight;
  const nativeLumenRadiusMm = Math.max(0.36, refRadiusMm * (1 - localDsFrac));
  const effectiveLumenRadiusMm = hasStent
    ? Math.max(nativeLumenRadiusMm, stentMeanRadiusMm)
    : nativeLumenRadiusMm;

  // Calcium parameters scaled to pullback position
  const localCalciumArcDeg = clamp(
    Math.round(lesion.calcificationArcDeg * (0.3 + 0.7 * lesionWeight)),
    0,
    360
  );
  const calcHalfArcRad = ((localCalciumArcDeg * Math.PI) / 180) * 0.5;
  const calcThicknessMm = clamp(lesion.calcificationThicknessMm || 0.45, 0.15, 1.2);
  const calciumFractured = Boolean(deployedStent?.calciumFractured || lesion.calciumFractured);
  const thrombusIntensity = hasStent ? 0 : clamp(lesion.thrombusBurden * lesionWeight, 0, 1);

  // Physical field radius in mm (IVUS penetrates deeper than OCT)
  const fovRadiusMm = mode === 'ivus' ? 4.5 : 3.6;
  const mmPerPx = fovRadiusMm / HALF_SIZE;
  const catheterRadiusMm = mode === 'ivus' ? 0.47 : 0.43;

  // Eccentric plaque thickness baseline (Glagov positive remodeling)
  const plaqueBulkMm = Math.max(0.14, (refRadiusMm - nativeLumenRadiusMm) * 1.12);
  const isLipidRich =
    lesion.morphology === 'fibro_lipid' || lesion.morphology === 'thrombotic_soft';

  // Seed varies gently with pullback so acoustic/optical speckle feels alive on scrub
  const frameSeed = Math.round(pb * 100) * 0.37 + (mode === 'oct' ? 11.3 : 3.7);

  for (let py = 0; py < FRAME_SIZE; py++) {
    const dyMm = (py - HALF_SIZE + 0.5) * mmPerPx;
    for (let px = 0; px < FRAME_SIZE; px++) {
      const dxMm = (px - HALF_SIZE + 0.5) * mmPerPx;
      const r = Math.hypot(dxMm, dyMm);
      const offset = (py * FRAME_SIZE + px) * 4;

      // Circular polar scope vignette outside detector radius
      if (r > fovRadiusMm * 0.99) {
        rgba[offset] = 5;
        rgba[offset + 1] = 6;
        rgba[offset + 2] = 9;
        rgba[offset + 3] = 255;
        continue;
      }

      const theta = Math.atan2(dyMm, dxMm);

      // 1. Imaging catheter core & protective sheath ring
      if (r < catheterRadiusMm) {
        let catVal = 0.04;
        if (Math.abs(r - catheterRadiusMm * 0.88) < 0.045) {
          catVal = mode === 'oct' ? 0.88 : 0.72;
        } else if (r < catheterRadiusMm * 0.34) {
          catVal = 0.14;
        }
        if (mode === 'oct') writeOctPixel(rgba, offset, catVal);
        else writeIvusPixel(rgba, offset, catVal);
        continue;
      }

      // 2. Angular tissue profile at angle theta
      const calcDelta = Math.abs(wrapAngleDiff(theta, CALC_CENTER_ANGLE_RAD));
      const inCalcArc = localCalciumArcDeg > 25 && calcDelta <= calcHalfArcRad;
      const inCalcCrack =
        calciumFractured &&
        inCalcArc &&
        Math.abs(wrapAngleDiff(theta, CALC_CENTER_ANGLE_RAD + 0.12)) < 0.085;

      // Eccentric plaque lobe centered near calc/plaque axis
      const plaqueLobe = 0.45 + 0.55 * Math.max(0, Math.cos(theta - CALC_CENTER_ANGLE_RAD));
      const localPlaqueThick = 0.1 + plaqueBulkMm * plaqueLobe;

      // Stent radius (slightly elliptical when under-expanded inside calcific arc)
      let rStent = stentMeanRadiusMm;
      if (hasStent && inCalcArc && !calciumFractured) {
        const pinch = clamp((100 - expansionPct) / 100, 0, 0.35) * 0.42;
        rStent = stentMeanRadiusMm * (1 - pinch * Math.cos((calcDelta / Math.max(0.2, calcHalfArcRad)) * (Math.PI * 0.5)));
      }

      // Wall lumen radius rLumen(theta):
      // Opposite the plaque shoulder, un-post-dilated stents leave an explicit malapposition gap!
      const malappLobe = Math.max(0, Math.cos(theta - (CALC_CENTER_ANGLE_RAD + Math.PI)));
      const localMalappGap = hasStent ? malappositionMm * (0.35 + 0.65 * malappLobe) : 0;

      // Lobulated thrombus protrusion if STEMI & unstented
      let thrombusProtrusion = 0;
      if (thrombusIntensity > 0.2) {
        const tLobe = Math.max(0, Math.cos(theta - (CALC_CENTER_ANGLE_RAD - 0.4)));
        const lobule = 0.65 + 0.35 * Math.sin(theta * 5 + pb * 6);
        thrombusProtrusion = thrombusIntensity * 0.48 * tLobe * lobule;
      }

      const baseWallR = hasStent
        ? rStent + localMalappGap
        : Math.max(
            catheterRadiusMm + 0.16,
            effectiveLumenRadiusMm * (1 + 0.08 * Math.cos(theta - (CALC_CENTER_ANGLE_RAD + Math.PI))) -
              thrombusProtrusion
          );

      const rLumen = Math.max(catheterRadiusMm + 0.12, baseWallR);
      const rIntimaOut = rLumen + (mode === 'oct' ? 0.075 : 0.11);
      const rCalcStart = rLumen + 0.11;
      const rCalcEnd = rCalcStart + calcThicknessMm;
      const rMediaIn = rLumen + localPlaqueThick;
      const rMediaOut = rMediaIn + (mode === 'oct' ? 0.18 : 0.22);
      const rAdvOut = rMediaOut + (mode === 'oct' ? 0.48 : 0.95);

      // 3. Guidewire bright reflection & dorsal shadow wedge (~11 deg)
      const gwAngleDiff = Math.abs(wrapAngleDiff(theta, GUIDEWIRE_ANGLE_RAD));
      const gwRadius = catheterRadiusMm + 0.18;
      const inGwShadow = gwAngleDiff < 0.095 && r > gwRadius;
      const onGwDot = gwAngleDiff < 0.075 && Math.abs(r - gwRadius) < 0.075;

      // 4. Stent strut positions & dorsal shadows / reverberations
      let strutHit = false;
      let inStrutShadow = false;
      let ivusReverbBoost = 0;
      if (hasStent) {
        const sector = TWO_PI / STRUT_COUNT;
        const nearestIdx = Math.round(theta / sector);
        const strutAngle = nearestIdx * sector;
        const dAng = Math.abs(wrapAngleDiff(theta, strutAngle));
        const strutHalfAng = mode === 'oct' ? 0.036 : 0.048;
        if (dAng < strutHalfAng) {
          if (Math.abs(r - rStent) < (mode === 'oct' ? 0.048 : 0.068)) {
            strutHit = true;
          } else if (r > rStent + 0.05) {
            if (mode === 'oct') {
              inStrutShadow = true;
            } else {
              // 40 MHz IVUS reverberation comet-tail behind metallic stent struts
              const dr = r - rStent;
              if (dr < 0.9) {
                const ring = Math.pow(Math.max(0, Math.cos(dr * 22)), 6);
                ivusReverbBoost = 0.52 * Math.exp(-dr * 2.6) * ring;
              }
            }
          }
        }
      }

      // Deterministic fine-grain acoustic/optical speckle
      const n1 = speckleNoise(px, py, frameSeed);
      const n2 = speckleNoise(px * 0.45, py * 0.45, frameSeed + 19.1);
      const speckle = 0.65 * n1 + 0.35 * n2;

      let intensity = 0.04;

      if (onGwDot) {
        intensity = 0.98;
      } else if (strutHit) {
        intensity = 1.0;
      } else if (r < rLumen) {
        // Inside arterial lumen
        if (mode === 'ivus') {
          // 40 MHz swirling ultrasonic blood speckle (no flush required)
          const swirl = 0.5 + 0.5 * Math.sin(r * 9.5 + theta * 3.0 + pb * 10);
          intensity = 0.07 + 0.14 * speckle * (0.6 + 0.4 * swirl);
          // Highlight subtle malapposition gap clarity between stent and wall
          if (hasStent && r > rStent + 0.05) {
            intensity *= 0.82;
          }
        } else if (!bloodCleared) {
          // Unflushed OCT: dense turbid RBC backscatter haze blocking outer wall!
          const distFromSheath = Math.max(0, r - catheterRadiusMm);
          const swirl = 0.55 + 0.45 * Math.sin(r * 13.0 - theta * 4.0 + pb * 12);
          const atten = Math.exp(-1.35 * distFromSheath);
          intensity = (0.42 + 0.42 * speckle * swirl) * atten;
        } else {
          // Contrast-flushed OCT: crystal-clear pitch-black lumen!
          intensity = 0.03 + 0.025 * speckle;
        }
      } else {
        // Vessel wall & plaque layers
        const depthIntoWall = r - rLumen;
        const octPenetration =
          mode === 'oct' ? Math.exp(-1.05 * Math.max(0, depthIntoWall - 0.35)) : 1.0;

        if (r < rIntimaOut) {
          // Bright intimal leading edge (or bright red thrombus rim)
          intensity =
            thrombusProtrusion > 0.14
              ? 0.72 + 0.2 * speckle
              : mode === 'oct'
              ? 0.84 + 0.12 * speckle
              : 0.76 + 0.18 * speckle;
        } else if (inCalcArc && !inCalcCrack && r >= rCalcStart) {
          if (mode === 'ivus') {
            // 40 MHz IVUS: intense white calcific leading arc + dense black acoustic shadow!
            if (r < rCalcStart + 0.16) {
              intensity = 0.94 + 0.06 * speckle;
            } else {
              intensity = 0.03 + 0.025 * speckle;
            }
          } else {
            // 1310 nm OCT: dark signal-poor calcific plate with razor-sharp inner AND outer borders!
            if (Math.abs(r - rCalcStart) < 0.055 || Math.abs(r - rCalcEnd) < 0.055) {
              intensity = (0.86 + 0.1 * speckle) * octPenetration;
            } else if (r < rCalcEnd) {
              intensity = (0.14 + 0.07 * speckle) * octPenetration;
            } else if (r < rMediaOut) {
              intensity = (0.24 + 0.1 * speckle) * octPenetration;
            } else {
              intensity = (0.48 + 0.2 * speckle) * Math.exp(-1.35 * depthIntoWall);
            }
          }
        } else if (r < rMediaIn) {
          // Fibrous plaque vs lipid core / thrombus shadow
          if (thrombusProtrusion > 0.16 && mode === 'oct') {
            // Red thrombus casts heavy dorsal optical attenuation
            intensity = 0.12 * Math.exp(-2.8 * depthIntoWall);
          } else if (isLipidRich && plaqueLobe > 0.62) {
            if (mode === 'oct') {
              // Thin bright fibrous cap (<65 um) over rapidly attenuating dark lipid core
              intensity =
                depthIntoWall < 0.16
                  ? 0.82 + 0.12 * speckle
                  : (0.16 + 0.08 * speckle) * Math.exp(-2.6 * depthIntoWall);
            } else {
              // Hypoechoic fibro-lipid plaque on IVUS
              intensity = 0.22 + 0.15 * speckle;
            }
          } else {
            // Homogeneous fibrous plaque
            intensity = (mode === 'oct' ? 0.64 : 0.56) + 0.18 * speckle;
            intensity *= octPenetration;
          }
        } else if (r < rMediaOut) {
          // Distinct hypoechoic / dark smooth-muscle media band (trilaminar landmark!)
          intensity = (mode === 'oct' ? 0.15 : 0.18) + 0.07 * speckle;
          intensity *= octPenetration;
        } else if (r < rAdvOut) {
          // Bright fibrous adventitia outside EEM
          const advFade = Math.exp(-1.2 * (r - rMediaOut));
          intensity =
            ((mode === 'oct' ? 0.68 : 0.62) + 0.24 * speckle) * advFade * octPenetration;
        } else {
          // Perivascular epicardial fat / myocardium background
          const farFade = Math.exp(-0.95 * (r - rAdvOut));
          intensity = (0.12 + 0.16 * speckle) * farFade * octPenetration;
        }

        // Unflushed OCT blinds the vessel wall behind dense blood swirl
        if (mode === 'oct' && !bloodCleared) {
          const wallAtten = Math.exp(-2.9 * Math.max(0.2, r - catheterRadiusMm));
          intensity = intensity * 0.22 * wallAtten + 0.06 * speckle * wallAtten;
        }
      }

      // Apply dorsal guidewire shadow, OCT stent shadow-box, or IVUS reverberation tail
      if (inGwShadow && !onGwDot) {
        intensity *= 0.06;
      } else if (inStrutShadow && !strutHit) {
        intensity *= 0.07;
      } else if (ivusReverbBoost > 0 && !strutHit) {
        intensity = clamp(intensity + ivusReverbBoost, 0, 1);
      }

      // Faint 1 mm concentric calibration ring tick marks
      const ringDist = Math.abs(r - Math.round(r));
      if (ringDist < 0.02 && r >= 1 && r <= fovRadiusMm - 0.3 && Math.abs(Math.sin(theta * 16)) > 0.92) {
        intensity = Math.max(intensity, 0.32);
      }

      if (mode === 'oct') {
        writeOctPixel(rgba, offset, intensity);
      } else {
        writeIvusPixel(rgba, offset, intensity);
      }
    }
  }

  const lumenDiameterMm = Number((effectiveLumenRadiusMm * 2).toFixed(2));
  const mlaMm2 = Number((Math.PI * effectiveLumenRadiusMm * effectiveLumenRadiusMm).toFixed(2));
  const stentAreaMm2 = hasStent
    ? Number((Math.PI * stentMeanRadiusMm * stentMeanRadiusMm).toFixed(2))
    : 0;

  let summaryText: string;
  if (mode === 'oct' && !bloodCleared) {
    summaryText = 'OCT Blood Swirl — Press Contrast Flush to clear lumen for crisp optical imaging';
  } else if (hasStent) {
    const statusLabel =
      expansionPct < 80
        ? 'Under-expanded — NC Post-Dil needed'
        : malappositionMm > 0.18
        ? 'Malapposition detected — NC Post-Dil advised'
        : 'Well-expanded & apposed';
    summaryText = `MSA ${stentAreaMm2.toFixed(1)} mm² (${Math.round(expansionPct)}%) · Malapp ${malappositionMm.toFixed(2)} mm · ${statusLabel}`;
  } else if (localCalciumArcDeg >= 180) {
    summaryText = `MLA ${mlaMm2.toFixed(1)} mm² (Ø ${lumenDiameterMm.toFixed(2)} mm) · Severe ${localCalciumArcDeg}° Ca²⁺ (${calcThicknessMm.toFixed(2)} mm)${calciumFractured ? ' — Fractured' : ' — NC Crack Required'}`;
  } else {
    summaryText = `MLA ${mlaMm2.toFixed(1)} mm² · Lumen Ø ${lumenDiameterMm.toFixed(2)} mm / Ref ${referenceDiameterMm.toFixed(2)} mm`;
  }

  return {
    width: FRAME_SIZE,
    height: FRAME_SIZE,
    rgba,
    lumenDiameterMm,
    mlaMm2,
    referenceDiameterMm: Number(referenceDiameterMm.toFixed(2)),
    stentAreaMm2,
    expansionPct: Math.round(expansionPct),
    calciumArcDeg: localCalciumArcDeg,
    malappositionMm: Number(malappositionMm.toFixed(2)),
    bloodCleared,
    summaryText,
  };
}
