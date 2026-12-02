// ============================================================================
// CoroVIST — Flagship WebGL2 4D Beating Thoracic X-Ray & Cardiac Cine Engine
//   • Pass 1 (WebGL2 Fragment Shader): Real-time 3D perspective ray-marched
//     thorax (T4-T11 spine shifting Right in LAO / Left in RAO, 8 pairs of
//     3D curved posterior/anterior ribs, breathing hemidiaphragm domes rising
//     in Cranial, beating 4D LV cardiac shadow + aortic knob, dual-scale CsI
//     quantum grain, lung wedge filter & 5.5 px soft lead collimation).
//   • Pass 2 (Native Cardiac Cine Polychromatic Beer-Lambert Composite):
//     Live 4D beating coronary tree + wallContacts focal tenting, focal
//     stenosis/calcification, TIMI 0 meniscus, myocardial blush, aortic sinus
//     reflux, ECG-gated Dynamic Coronary Roadmap (DCR), pulsatile Ellis III
//     pericardial contrast jet, and authentic radiopaque PCI hardware (6F Guide,
//     0.014" wire + single-source jTipPoints, twin Pt-Ir balloon markers,
//     inflating dog-boning balloon, and gossamer DES stent lattice).
//   • Automatic Canvas2D fallback when WebGL2 is absent (e.g., Node/Vitest).
// ============================================================================

import {
  AnatomicalCalloutPin,
  CardiacCase,
  CardiacSimulationState,
  CoronaryGraph,
  LesionClinicalAnnotation,
  PciDeviceState,
  Vec3,
  WallBulgeContact,
} from '../types/coronary';
import {
  CardiacProjectionCamera,
  createCardiacCamera,
  projectCardiac3DTo2D,
} from './thoracicProjection';

export interface ThoracicRenderResult {
  kVp: number;
  mA: number;
  gpuActive: boolean;
}

export interface ThoracicOverlayOptions {
  showPins?: boolean;
  calloutPins?: AnatomicalCalloutPin[];
  lesionAnnotation?: LesionClinicalAnnotation;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function normalize3(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z);
  if (l < 1e-6) return { x: 0, y: 0, z: 1 };
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

// ============================================================================
// WebGL2 Pass 1 — Real-Time 4D Beating Thoracic X-Ray Attenuation Shader
// ============================================================================

const THORAX_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const THORAX_FS = `#version 300 es
precision highp float;

out vec4 fragColor;

uniform vec2 uRes;
uniform vec3 uSrc;
uniform vec3 uIso;
uniform vec3 uAxU;
uniform vec3 uAxV;
uniform vec3 uBeamDir;
uniform float uSod;
uniform float uPxPerMm;
uniform float uCardiacPhase;
uniform float uRespPhase;
uniform float uBreathHold;
uniform float uStemiAkinesia;
uniform float uIsCine;
uniform float uLiveXray;
uniform float uNoiseSeed;
uniform float uColX;
uniform float uColY;
uniform float uKvNorm;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Smooth systolic myocardial contraction envelope (0 = end-diastole, 1 = end-systole @ 0.34)
float cardiacContraction(float tau) {
  float t = fract(tau);
  if (t < 0.34) {
    float s = sin(3.14159265 * t / 0.68);
    return s * s;
  }
  float d = t - 0.34;
  float c = cos(3.14159265 * d / 1.32);
  float kick = 0.08 * exp(-pow((t - 0.92) / 0.045, 2.0));
  return exp(-6.2 * d) * c * c + kick;
}

float respEnvelope(float rp) {
  return pow(0.5 * (1.0 - cos(6.2831853 * fract(rp))), 1.35);
}

void main() {
  // gl_FragCoord.y is bottom-up; convert to top-down pixel coordinates matching Canvas2D
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 pxTopDown = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);

  // Soft 5.5 px penumbra lead collimation shutters
  float colPxX = clamp(uColX, 0.0, 0.42) * uRes.x;
  float colPxY = clamp(uColY, 0.0, 0.42) * uRes.y;
  float pen = 5.5;
  float shL = smoothstep(colPxX - pen, colPxX + pen, pxTopDown.x);
  float shR = smoothstep(colPxX - pen, colPxX + pen, uRes.x - pxTopDown.x);
  float shT = smoothstep(colPxY - pen, colPxY + pen, pxTopDown.y);
  float shB = smoothstep(colPxY - pen, colPxY + pen, uRes.y - pxTopDown.y);
  float shutter = shL * shR * shT * shB;
  if (shutter < 0.002) {
    fragColor = vec4(0.025, 0.030, 0.036, 1.0);
    return;
  }

  // Construct exact perspective X-ray ray in DICOM LPS (mm)
  float uMm = (pxTopDown.x - uRes.x * 0.5) / max(0.05, uPxPerMm);
  float vMm = (uRes.y * 0.5 - pxTopDown.y) / max(0.05, uPxPerMm);
  vec3 isoPt = uIso + uAxU * uMm + uAxV * vMm;
  vec3 rayDir = normalize(isoPt - uSrc);

  // 4D cardiac & diaphragmatic kinematics
  float sCont = cardiacContraction(uCardiacPhase);
  float sResp = (1.0 - clamp(uBreathHold, 0.0, 1.0)) * respEnvelope(uRespPhase);
  float respDz = -7.8 * sResp;
  float respDy = -2.0 * sResp;
  float lvContract = sCont * (1.0 - 0.55 * clamp(uStemiAkinesia, 0.0, 1.0));

  // Ray-march 30 steps through the thoracic slab centered around isocenter
  float tMid = dot(uIso - uSrc, rayDir);
  const int STEPS = 30;
  float slabHalf = 148.0;
  float tStart = tMid - slabHalf;
  float dt = (slabHalf * 2.0) / float(STEPS);

  float tauSoft = 0.0;
  float tauBone = 0.0;

  // Heart center (slightly left +X, anterior -Y, inferior -Z)
  vec3 heartCtr = vec3(19.0 - 3.6 * lvContract, -17.0 + respDy + 2.2 * lvContract, -27.0 + respDz + 2.5 * sCont);
  vec3 heartRad = vec3(53.0 - 5.2 * lvContract, 44.0 - 3.5 * lvContract, 55.0 - 3.0 * sCont);

  // Right & Left lung cavity ellipsoids
  vec3 lungL = vec3(66.0, 8.0, 10.0 + respDz * 0.35);
  vec3 lungR = vec3(-66.0, 8.0, 16.0 + respDz * 0.35);
  vec3 lungRad = vec3(54.0, 74.0, 108.0);

  // Thoracic cage rib ellipsoid radius
  vec2 ribCageXY = vec2(126.0, 96.0);

  for (int i = 0; i < STEPS; i++) {
    float t = tStart + (float(i) + 0.5) * dt;
    vec3 p = uSrc + rayDir * t;

    // 1. Outer thorax soft-tissue envelope (elliptical cylinder)
    vec2 bodyN = vec2(p.x / 158.0, (p.y - 12.0) / 112.0);
    float bodyD2 = dot(bodyN, bodyN);
    if (bodyD2 > 1.05) continue;
    float inBody = smoothstep(1.05, 0.88, bodyD2);

    // Base chest-wall soft tissue
    float muSoft = 0.0046 * inBody;

    // 2. Aerated lung cavities subtract soft tissue -> bright radiolucent lung fields!
    vec3 dL = (p - lungL) / lungRad;
    vec3 dR = (p - lungR) / lungRad;
    float inLungL = smoothstep(1.06, 0.68, dot(dL, dL));
    float inLungR = smoothstep(1.06, 0.68, dot(dR, dR));
    float lungMask = max(inLungL, inLungR);
    muSoft = mix(muSoft, 0.00125, lungMask * 0.84);

    // Subtle bronchovascular pulmonary hilar markings radiating from mediastinum
    float hilarDist = length(vec2(abs(p.x) - 34.0, p.z - 8.0)) + abs(p.y - 10.0) * 0.4;
    float hilar = exp(-hilarDist * 0.038) * lungMask;
    muSoft += 0.0014 * hilar;

    // 3. Beating 4D Cardiac Silhouette (LV + RV + Mediastinum + Aortic Knob)
    // Gentle anatomical oblique tilt toward LV apex (+X, -Y, -Z)
    vec3 hp = p - heartCtr;
    vec3 hRot = vec3(
      hp.x * 0.90 + hp.z * 0.43,
      hp.y,
      -hp.x * 0.43 + hp.z * 0.90
    );
    float heartD2 = dot(hRot / heartRad, hRot / heartRad);
    float inHeart = smoothstep(1.12, 0.72, heartD2);

    // Ascending Aorta + Aortic Arch Knob (+Z superiorly, slightly left-posterior)
    vec3 archP = (p - vec3(4.0, 2.0, 38.0 + respDz * 0.25)) / vec3(24.0, 22.0, 34.0);
    float inArch = smoothstep(1.08, 0.62, dot(archP, archP));
    // Descending thoracic aorta (left paraspinal band)
    float descD = length(vec2(p.x - 16.0, p.y - 54.0));
    float inDesc = smoothstep(17.0, 9.0, descD) * smoothstep(55.0, 25.0, p.z);
    float cardioMask = max(inHeart, max(inArch * 0.82, inDesc * 0.65));
    muSoft += 0.0044 * cardioMask;

    // 4. Right & Left Breathing Hemidiaphragm Domes + Dense Subdiaphragmatic Liver/Abdomen
    // Right dome sits ~10 mm higher than Left dome; posteriorly centered so CRAN lifts it visibly!
    float domeBaseZ = -70.0 + respDz + (p.x < 0.0 ? 8.5 : -2.5);
    float domeCurve = -0.0026 * pow(abs(p.x) - 42.0, 2.0) - 0.0032 * pow(p.y - 20.0, 2.0);
    float diaphZ = domeBaseZ + domeCurve;
    float belowDiaph = smoothstep(diaphZ + 9.0, diaphZ - 11.0, p.z);
    muSoft += 0.0066 * belowDiaph * inBody;

    // 5. Thoracic Vertebral Column (T4-T11 at posterior Y = +86 mm -> shifts RIGHT in LAO, LEFT in RAO!)
    float spineX = (p.x + 4.0) / 18.5;
    float spineY = (p.y - 84.0) / 17.5;
    float spineR2 = spineX * spineX + spineY * spineY;
    float inSpineBody = smoothstep(1.12, 0.52, spineR2);
    if (inSpineBody > 0.005) {
      // Intervertebral disc spaces every 26 mm along Z + crisp cortical endplates
      float zMod = fract((p.z + 180.0) / 26.0);
      float discGap = smoothstep(0.03, 0.12, zMod) * smoothstep(0.97, 0.88, zMod);
      float endplate = (exp(-pow((zMod - 0.14) / 0.045, 2.0)) + exp(-pow((zMod - 0.86) / 0.045, 2.0))) * 0.45;
      // Bilateral cortical pedicle rings + posterior spinous process
      float pedicle = smoothstep(0.55, 0.18, length(vec2(abs(p.x + 4.0) - 13.5, (zMod - 0.5) * 26.0)) / 9.0)
                    * smoothstep(14.0, 5.0, abs(p.y - 98.0));
      tauBone += (0.0072 * inSpineBody * (0.28 + 0.72 * discGap + endplate) + 0.0034 * pedicle) * dt;
    }

    // 6. 3D Curved Posterior & Anterior Rib Cage Arcs (sloping downward anteriorly)
    vec2 ribN = vec2(p.x / ribCageXY.x, (p.y - 10.0) / ribCageXY.y);
    float ribShell = abs(length(ribN) - 1.0);
    if (ribShell < 0.095 && p.z > -115.0 && p.z < 120.0) {
      float ribWall = smoothstep(0.095, 0.022, ribShell);
      // Ribs slope downward anteriorly (-Y) and gently follow respiration
      float slopeZ = p.z - respDz * 0.42 + (p.y - 10.0) * 0.24 - abs(p.x) * 0.05;
      float ribPhase = fract((slopeZ + 220.0) / 25.5);
      float ribBand = exp(-pow((ribPhase - 0.5) / 0.135, 2.0));
      // Posterior ribs (+Y) are thicker & sharper; anterior ribs (-Y) softer; skip midline sternum gap
      float sternalGap = smoothstep(12.0, 26.0, abs(p.x)) + smoothstep(-20.0, 20.0, p.y);
      float postBoost = mix(0.52, 1.08, smoothstep(-75.0, 75.0, p.y));
      tauBone += 0.0044 * ribWall * ribBand * postBoost * clamp(sternalGap, 0.2, 1.0) * dt;
    }

    tauSoft += muSoft * dt;
  }

  // Polychromatic Beer-Lambert X-ray transmission (high kVp in steep Spider hardens bone contrast)
  float kvHardening = mix(1.08, 0.86, clamp(uKvNorm, 0.0, 1.0));
  float atten = tauSoft * 0.88 + tauBone * (1.22 * kvHardening);
  float trans = exp(-atten);

  // Authentic Siemens ARTIS / Philips Azurion LUT tone curve (aerated lungs ~0.80, LV ~0.46, spine ~0.24)
  float lum = pow(clamp(trans * 1.18, 0.04, 0.96), 0.74);

  // Subtle translucent lung-field wedge equalization (prevents lung corners blowing out white)
  vec2 centered = (pxTopDown / uRes) * 2.0 - 1.0;
  float r2 = dot(centered, centered);
  float wedge = 1.0 - 0.11 * smoothstep(0.42, 1.25, r2);
  // Subtle anode heel effect (slightly brighter on cathode / inferior side)
  float heel = 1.0 - 0.03 * centered.y;
  lum = clamp(lum * wedge * heel, 0.07, 0.88);

  // Two-scale signal-dependent Poisson CsI quantum mottle
  // 7.5 fps Fluoro has noticeably richer low-dose mottle; 15 fps Cine is silky fine diagnostic grain
  vec2 seedOff = vec2(uNoiseSeed * 17.31, uNoiseSeed * 31.17);
  float nFine = hash12(floor(pxTopDown) + seedOff) - 0.5;
  float nCoarse = hash12(floor(pxTopDown * 0.5) + seedOff * 1.7) - 0.5;
  float doseNoise = mix(0.052, 0.017, uIsCine) * mix(0.55, 1.0, uLiveXray);
  // Quantum noise scales inversely with sqrt(signal) so dark spine/diaphragm is grainier than bright lung
  float relNoise = doseNoise / sqrt(max(0.14, lum));
  lum = clamp(lum + (nFine * 0.65 + nCoarse * 0.35) * relNoise, 0.05, 0.90);

  // Neutral hospital monochrome P45 phosphor tint (imperceptible cool-silver clinical balance)
  vec3 col = vec3(lum * 0.975, lum * 0.992, lum * 1.010);
  // Blend outside soft collimation shutters into matte lead-blade charcoal
  vec3 leadCol = vec3(0.025, 0.030, 0.036);
  col = mix(leadCol, col, shutter);

  fragColor = vec4(col, 1.0);
}
`;

interface GlThoraxContext {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  vao: WebGLVertexArrayObject | null;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

let cachedGl: GlThoraxContext | null = null;
let glInitAttempted = false;

function initGlThorax(): GlThoraxContext | null {
  if (glInitAttempted) return cachedGl;
  glInitAttempted = true;
  if (typeof document === 'undefined') return null;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    if (!gl) return null;

    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, THORAX_VS);
    const fs = compile(gl.FRAGMENT_SHADER, THORAX_FS);
    if (!vs || !fs) return null;

    const program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }

    const vao = gl.createVertexArray();
    const uNames = [
      'uRes',
      'uSrc',
      'uIso',
      'uAxU',
      'uAxV',
      'uBeamDir',
      'uSod',
      'uPxPerMm',
      'uCardiacPhase',
      'uRespPhase',
      'uBreathHold',
      'uStemiAkinesia',
      'uIsCine',
      'uLiveXray',
      'uNoiseSeed',
      'uColX',
      'uColY',
      'uKvNorm',
    ];
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    for (const name of uNames) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }

    cachedGl = { canvas, gl, program, vao, uniforms };
    return cachedGl;
  } catch {
    return null;
  }
}

export function isWebGlThoracicActive(): boolean {
  return initGlThorax() !== null;
}

// Reusable offscreen white-cleared canvas for liquid-ink 'darken' coronary iodine compositing
// (eliminates overlapping round-cap joint dot-beading when multiplied ONCE onto thorax!)
let cachedIodineCanvas: HTMLCanvasElement | null = null;
let cachedIodineCtx: CanvasRenderingContext2D | null = null;

function acquireIodineLayer(
  w: number,
  h: number
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  if (!cachedIodineCanvas) {
    cachedIodineCanvas = document.createElement('canvas');
    cachedIodineCtx = cachedIodineCanvas.getContext('2d');
  }
  if (!cachedIodineCanvas || !cachedIodineCtx) return null;
  const rw = Math.max(1, Math.round(w));
  const rh = Math.max(1, Math.round(h));
  if (cachedIodineCanvas.width !== rw || cachedIodineCanvas.height !== rh) {
    cachedIodineCanvas.width = rw;
    cachedIodineCanvas.height = rh;
  }
  return { canvas: cachedIodineCanvas, ctx: cachedIodineCtx };
}

// ============================================================================
// AEC Dose / Tube Telemetry Calculation
// ============================================================================

function computeCardiacAec(sim: CardiacSimulationState): { kVp: number; mA: number; kvNorm: number } {
  const lr = Math.abs(sim.cArm.laoRaoDeg);
  const cc = Math.abs(sim.cArm.cranCaudDeg);
  // Steep oblique & LAO Caudal (Spider) traverse thicker spine/liver -> higher kVp & mA
  const spiderExtra =
    sim.cArm.laoRaoDeg > 20 && sim.cArm.cranCaudDeg < -12
      ? ((sim.cArm.laoRaoDeg - 20) * (-sim.cArm.cranCaudDeg - 12)) / 650
      : 0;
  const obliquity = (lr / 50) * 0.55 + (cc / 40) * 0.45 + spiderExtra * 0.55;
  const fovBoost = clamp((22 - sim.cArm.fovCm) / 14, 0, 1) * 0.25;
  const isCine = sim.fluoroMode === 'cine' || sim.contrast.cineActive;

  const kVp = clamp(
    (isCine ? 78 : 73) + obliquity * 24 + fovBoost * 6,
    70,
    112
  );
  const mA = clamp(
    (isCine ? 340 : 95) * (1 + obliquity * 0.65 + fovBoost * 0.3),
    65,
    680
  );
  const kvNorm = clamp((kVp - 70) / 40, 0, 1);
  return { kVp, mA, kvNorm };
}

// ============================================================================
// Canvas2D Procedural Thorax Fallback (Node / Software No-GL Safety Net)
// ============================================================================

function renderThoraxCanvas2DFallback(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cam: CardiacProjectionCamera,
  sim: CardiacSimulationState
): void {
  // Aerated bright lung field base
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.46, Math.min(w, h) * 0.08, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
  bg.addColorStop(0, '#c6ccd2');
  bg.addColorStop(0.65, '#aeb5bd');
  bg.addColorStop(1, '#858d96');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const tau = sim.kinematics.cardiacPhase;
  const sCont = tau < 0.34 ? Math.pow(Math.sin((Math.PI * tau) / 0.68), 2) : Math.exp(-6.2 * (tau - 0.34));
  const sResp = sim.kinematics.breathHoldActive
    ? 0
    : Math.pow(0.5 * (1 - Math.cos(Math.PI * 2 * sim.kinematics.respPhase)), 1.35);
  const respDz = -7.8 * sResp;

  // Thoracic Spine (projected from LPS Y = +84 mm -> shifts Right in LAO, Left in RAO)
  const spTop = projectCardiac3DTo2D({ x: -4, y: 84, z: 75 }, cam);
  const spBot = projectCardiac3DTo2D({ x: -4, y: 84, z: -120 }, cam);
  if (spTop.visible || spBot.visible) {
    ctx.save();
    ctx.strokeStyle = 'rgba(46, 52, 60, 0.55)';
    ctx.lineWidth = Math.max(24, 34 * cam.pxPerMmAtIso);
    ctx.beginPath();
    ctx.moveTo(spTop.x, spTop.y);
    ctx.lineTo(spBot.x, spBot.y);
    ctx.stroke();
    ctx.restore();
  }

  // Curved posterior rib arcs
  ctx.save();
  ctx.strokeStyle = 'rgba(65, 73, 82, 0.24)';
  ctx.lineWidth = Math.max(5, 8.5 * cam.pxPerMmAtIso);
  for (let r = -3; r <= 4; r++) {
    const zBase = r * 25 + respDz * 0.4;
    const pL = projectCardiac3DTo2D({ x: -118, y: 20, z: zBase - 12 }, cam);
    const pM = projectCardiac3DTo2D({ x: 0, y: 78, z: zBase + 14 }, cam);
    const pR = projectCardiac3DTo2D({ x: 118, y: 20, z: zBase - 12 }, cam);
    ctx.beginPath();
    ctx.moveTo(pL.x, pL.y);
    ctx.quadraticCurveTo(pM.x, pM.y, pR.x, pR.y);
    ctx.stroke();
  }
  ctx.restore();

  // Beating Cardiac Silhouette
  const hc = projectCardiac3DTo2D({ x: 18 - 3.5 * sCont, y: -16, z: -26 + respDz }, cam);
  if (hc.visible) {
    const rx = (52 - 5 * sCont) * hc.scalePxPerMm;
    const ry = (56 - 3 * sCont) * hc.scalePxPerMm;
    const g = ctx.createRadialGradient(hc.x, hc.y, rx * 0.15, hc.x, hc.y, Math.max(rx, ry) * 1.1);
    g.addColorStop(0, 'rgba(62, 69, 78, 0.62)');
    g.addColorStop(0.75, 'rgba(72, 80, 90, 0.45)');
    g.addColorStop(1, 'rgba(85, 93, 102, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(hc.x, hc.y, rx, ry, -0.35, 0, Math.PI * 2);
    ctx.fill();
  }

  // Breathing Hemidiaphragm Dome (rises UP in Cranial, drops in Caudal)
  const dCenter = projectCardiac3DTo2D({ x: 0, y: 20, z: -72 + respDz }, cam);
  ctx.save();
  ctx.fillStyle = 'rgba(42, 48, 55, 0.65)';
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, dCenter.y + 18);
  ctx.quadraticCurveTo(w * 0.5, dCenter.y - 24, w, dCenter.y + 24);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Collimation shutters
  const colX = clamp(sim.cArm.collimationX, 0, 0.42) * w;
  const colY = clamp(sim.cArm.collimationY, 0, 0.42) * h;
  if (colX > 0.5 || colY > 0.5) {
    ctx.fillStyle = '#07090c';
    if (colX > 0.5) {
      ctx.fillRect(0, 0, colX, h);
      ctx.fillRect(w - colX, 0, colX, h);
    }
    if (colY > 0.5) {
      ctx.fillRect(0, 0, w, colY);
      ctx.fillRect(0, h - colY, w, colY);
    }
  }
}

// ============================================================================
// Live 4D Coronary Endpoint Helper with Local Wall-Tenting Contacts
// ============================================================================

function getLiveNodePosition(
  graph: CoronaryGraph,
  sim: CardiacSimulationState,
  nodeIdx: number,
  nodeId: string,
  contacts: WallBulgeContact[]
): { pos: Vec3; radius: number } {
  const lp = sim.kinematics.livePositions;
  const lr = sim.kinematics.liveRadii;
  const node = graph.nodes[nodeId];
  let x: number;
  let y: number;
  let z: number;
  if (lp && lp.length > nodeIdx * 3 + 2) {
    x = lp[nodeIdx * 3];
    y = lp[nodeIdx * 3 + 1];
    z = lp[nodeIdx * 3 + 2];
  } else {
    x = node.position.x;
    y = node.position.y;
    z = node.position.z;
  }
  let r = lr && lr.length > nodeIdx ? lr[nodeIdx] : node.radius;

  // Apply focal directional wall tenting from wire/catheter wallContacts
  for (let k = 0; k < contacts.length; k++) {
    const wc = contacts[k];
    if (!wc || !(wc.bulgeMm > 0.01) || !(wc.radiusOfInfluenceMm > 0.2)) continue;
    const dx = x - wc.position.x;
    const dy = y - wc.position.y;
    const dz = z - wc.position.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    const rInf = wc.radiusOfInfluenceMm;
    if (distSq >= rInf * rInf) continue;
    const u = 1 - Math.sqrt(distSq) / rInf;
    const sm = u * u * (3 - 2 * u);
    const w = sm * sm;
    const b = wc.bulgeMm * w;
    x += wc.normal.x * (b * 0.45);
    y += wc.normal.y * (b * 0.45);
    z += wc.normal.z * (b * 0.45);
    r += b * 0.55;
  }

  return { pos: { x, y, z }, radius: Math.max(0.14, r) };
}

// ============================================================================
// Pass 2 — Native Coronary Contrast, DCR Roadmap, Ellis Perf & PCI Devices
// ============================================================================

function drawCoronaryTreeAndContrast(
  ctx: CanvasRenderingContext2D,
  cam: CardiacProjectionCamera,
  cardiacCase: CardiacCase,
  sim: CardiacSimulationState
): void {
  const graph = cardiacCase.graph;
  const ids = graph.orderedNodeIds;
  const n = ids.length;
  const contacts = sim.kinematics.wallContacts ?? [];

  // Precompute live 2D projected nodes once
  const nodeIndexMap = new Map<string, number>();
  const projX = new Float32Array(n);
  const projY = new Float32Array(n);
  const projR = new Float32Array(n);
  const projVis = new Uint8Array(n);
  const livePosArr: Vec3[] = new Array(n);

  for (let i = 0; i < n; i++) {
    const id = ids[i];
    nodeIndexMap.set(id, i);
    const { pos, radius } = getLiveNodePosition(graph, sim, i, id, contacts);
    livePosArr[i] = pos;
    const pr = projectCardiac3DTo2D(pos, cam);
    projX[i] = pr.x;
    projY[i] = pr.y;
    projR[i] = radius * pr.scalePxPerMm;
    projVis[i] = pr.visible ? 1 : 0;
  }

  const contrast = sim.contrast;
  const lesion = sim.lesion;
  const isCine = sim.fluoroMode === 'cine' || contrast.cineActive;

  // Use offscreen white-cleared iodine layer with 'darken' (min(dst, src)) so overlapping
  // round-cap arterial node joints NEVER double-darken into dot beads, then multiply ONCE!
  const iodineLayer = acquireIodineLayer(cam.width, cam.height);
  const ictx = iodineLayer ? iodineLayer.ctx : ctx;
  if (iodineLayer) {
    ictx.save();
    ictx.setTransform(1, 0, 0, 1, 0, 0);
    ictx.globalCompositeOperation = 'source-over';
    ictx.fillStyle = '#ffffff';
    ictx.fillRect(0, 0, iodineLayer.canvas.width, iodineLayer.canvas.height);
  }

  // 1. Soft Myocardial Capillary Blush (MBG 0-3) across perfused distal nodes
  if (contrast.myocardialBlush > 0.04) {
    ictx.save();
    ictx.globalCompositeOperation = 'multiply';
    const blushBase = clamp(contrast.myocardialBlush * (isCine ? 0.24 : 0.14), 0, 0.28);
    for (let i = 0; i < n; i += 4) {
      if (!projVis[i]) continue;
      const node = graph.nodes[ids[i]];
      if (!node || !node.isTargetTerritory || node.apexFrac < 0.35) continue;
      const flow = contrast.nodeFlowFactor[ids[i]] ?? 0;
      if (flow < 0.22) continue;
      const rad = Math.max(14, 24 * cam.pxPerMmAtIso);
      const a = blushBase * flow;
      const g = ictx.createRadialGradient(projX[i], projY[i], rad * 0.1, projX[i], projY[i], rad);
      g.addColorStop(0, `rgba(68, 74, 82, ${a.toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ictx.fillStyle = g;
      ictx.beginPath();
      ictx.arc(projX[i], projY[i], rad, 0, Math.PI * 2);
      ictx.fill();
    }
    ictx.restore();
  }

  // 2. Aortic Sinus Contrast Reflux Puff (visible during brisk injection / TIMI 0 cutoff)
  if (contrast.aorticReflux > 0.04) {
    const ostIdx = nodeIndexMap.get(graph.targetOstiumNodeId);
    if (ostIdx !== undefined && projVis[ostIdx]) {
      ictx.save();
      ictx.globalCompositeOperation = 'multiply';
      const rx = projX[ostIdx];
      const ry = projY[ostIdx];
      const rad = Math.max(14, (10 + contrast.aorticReflux * 12) * cam.pxPerMmAtIso);
      const a = clamp(contrast.aorticReflux * 0.48, 0, 0.52);
      const g = ictx.createRadialGradient(rx, ry, rad * 0.1, rx, ry, rad);
      g.addColorStop(0, `rgba(42, 48, 56, ${a.toFixed(3)})`);
      g.addColorStop(0.55, `rgba(92, 98, 108, ${(a * 0.55).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ictx.fillStyle = g;
      ictx.beginPath();
      ictx.arc(rx, ry, rad, 0, Math.PI * 2);
      ictx.fill();
      ictx.restore();
    }
  }

  // 3. Faint Radiopaque Coronary Calcification Tram-Track (visible on severe calcific lesions pre-contrast!)
  if (lesion.calcificationArcDeg >= 160 && lesion.coveredNodeIds.length >= 2) {
    ictx.save();
    ictx.globalCompositeOperation = iodineLayer ? 'darken' : 'multiply';
    ictx.lineCap = 'round';
    ictx.lineJoin = 'round';
    const calcAlpha = clamp(
      ((lesion.calcificationArcDeg - 130) / 230) * (lesion.calciumFractured ? 0.14 : 0.24),
      0.06,
      0.26
    );
    const calcGray = Math.round((1 - calcAlpha * 0.85) * 255);
    ictx.strokeStyle = `rgb(${calcGray}, ${calcGray}, ${Math.min(255, calcGray + 4)})`;
    ictx.lineWidth = 1.4;
    for (let k = 0; k < lesion.coveredNodeIds.length - 1; k++) {
      const i0 = nodeIndexMap.get(lesion.coveredNodeIds[k]);
      const i1 = nodeIndexMap.get(lesion.coveredNodeIds[k + 1]);
      if (i0 === undefined || i1 === undefined || !projVis[i0] || !projVis[i1]) continue;
      const dx = projX[i1] - projX[i0];
      const dy = projY[i1] - projY[i0];
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const off = Math.max(2.2, ((projR[i0] + projR[i1]) * 0.5) * 1.15);
      ictx.beginPath();
      ictx.moveTo(projX[i0] + nx * off, projY[i0] + ny * off);
      ictx.lineTo(projX[i1] + nx * off, projY[i1] + ny * off);
      ictx.moveTo(projX[i0] - nx * off, projY[i0] - ny * off);
      ictx.lineTo(projX[i1] - nx * off, projY[i1] - ny * off);
      ictx.stroke();
    }
    ictx.restore();
  }

  // 4. Native Polychromatic Beer-Lambert Coronary Iodine Opacification
  //    2-pass 'darken' (min(dst, src)) on white iodineCanvas: penumbra pass -> dense core pass.
  //    Zero joint dot-beading — seamless liquid-ink arterial silhouette!
  //    Wide aneurysms (Kawasaki r <= 11 mm) & abrupt caliber transitions use smooth tapered tangent capsules.
  const drawIodineSegment = (
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
    color: string
  ) => {
    const maxR = Math.max(r0, r1);
    if (maxR > 4.2 && Math.abs(r1 - r0) > 1.1) {
      const dx = x1 - x0;
      const dy = y1 - y0;
      const dist = Math.hypot(dx, dy);
      ictx.fillStyle = color;
      if (dist > 0.5) {
        const nx = -dy / dist;
        const ny = dx / dist;
        ictx.beginPath();
        ictx.moveTo(x0 + nx * r0, y0 + ny * r0);
        ictx.lineTo(x1 + nx * r1, y1 + ny * r1);
        ictx.lineTo(x1 - nx * r1, y1 - ny * r1);
        ictx.lineTo(x0 - nx * r0, y0 - ny * r0);
        ictx.closePath();
        ictx.fill();
      }
      ictx.beginPath();
      ictx.arc(x0, y0, r0, 0, Math.PI * 2);
      ictx.arc(x1, y1, r1, 0, Math.PI * 2);
      ictx.fill();
    } else {
      ictx.strokeStyle = color;
      ictx.lineWidth = Math.max(0.95, r0 + r1);
      ictx.beginPath();
      ictx.moveTo(x0, y0);
      ictx.lineTo(x1, y1);
      ictx.stroke();
    }
  };

  ictx.save();
  ictx.globalCompositeOperation = iodineLayer ? 'darken' : 'multiply';
  ictx.lineCap = 'round';
  ictx.lineJoin = 'round';

  const kvAttenGain = isCine ? 1.12 : 0.94;
  // Pass 4a: Outer cylindrical penumbra across all opacified arterial segments
  for (let i = 0; i < n; i++) {
    const node = graph.nodes[ids[i]];
    if (!node || !node.parentId) continue;
    const pIdx = nodeIndexMap.get(node.parentId);
    if (pIdx === undefined || !projVis[i] || !projVis[pIdx]) continue;
    if (node.zone === 'aorta_root') continue;

    const c0 = contrast.nodeConcentration[node.parentId] ?? 0;
    const c1 = contrast.nodeConcentration[ids[i]] ?? 0;
    const conc = (c0 + c1) * 0.5;
    if (conc <= 0.015) continue;

    const rAvgMm = Math.min(
      11.0,
      ((sim.kinematics.liveRadii[pIdx] ?? graph.nodes[node.parentId].radius) +
        (sim.kinematics.liveRadii[i] ?? node.radius)) *
        0.5
    );
    const tauIodine = 2.0 * Math.min(rAvgMm, 7.5) * conc * 0.42 * kvAttenGain;
    const transEdge = Math.exp(-tauIodine * 0.48);

    const edgeGray = Math.round(clamp(transEdge, 0.22, 0.96) * 255);
    const color = `rgb(${edgeGray}, ${edgeGray}, ${Math.min(255, edgeGray + 4)})`;
    drawIodineSegment(
      projX[pIdx],
      projY[pIdx],
      Math.max(0.65, projR[pIdx] + 0.72),
      projX[i],
      projY[i],
      Math.max(0.65, projR[i] + 0.72),
      color
    );
  }

  // Pass 4b: Dense dark iodine lumen core across all opacified arterial segments
  for (let i = 0; i < n; i++) {
    const node = graph.nodes[ids[i]];
    if (!node || !node.parentId) continue;
    const pIdx = nodeIndexMap.get(node.parentId);
    if (pIdx === undefined || !projVis[i] || !projVis[pIdx]) continue;
    if (node.zone === 'aorta_root') continue;

    const c0 = contrast.nodeConcentration[node.parentId] ?? 0;
    const c1 = contrast.nodeConcentration[ids[i]] ?? 0;
    const conc = (c0 + c1) * 0.5;
    if (conc <= 0.015) continue;

    const rAvgMm = Math.min(
      11.0,
      ((sim.kinematics.liveRadii[pIdx] ?? graph.nodes[node.parentId].radius) +
        (sim.kinematics.liveRadii[i] ?? node.radius)) *
        0.5
    );
    const tauIodine = 2.0 * Math.min(rAvgMm, 7.5) * conc * 0.42 * kvAttenGain;
    const transCenter = Math.exp(-tauIodine);

    const coreGray = Math.round(clamp(transCenter, 0.07, 0.92) * 255);
    const color = `rgb(${coreGray}, ${coreGray}, ${Math.min(255, coreGray + 3)})`;
    drawIodineSegment(
      projX[pIdx],
      projY[pIdx],
      Math.max(0.48, projR[pIdx] * 0.88),
      projX[i],
      projY[i],
      Math.max(0.48, projR[i] * 0.88),
      color
    );
  }

  // Blunt convex TIMI 0 thrombotic meniscus cutoff at occluded lesion
  if (lesion.percentDiameterStenosis >= 95 && !lesion.preDilated && !lesion.stented) {
    const aIdx = nodeIndexMap.get(lesion.anchorNodeId);
    if (aIdx !== undefined && projVis[aIdx]) {
      const cMen = contrast.nodeConcentration[lesion.anchorNodeId] ?? 0;
      if (cMen > 0.18) {
        const mr = Math.max(2.6, projR[aIdx] * 1.25);
        const gray = Math.round(clamp(Math.exp(-cMen * 1.35), 0.10, 0.8) * 255);
        ictx.fillStyle = `rgb(${gray}, ${gray}, ${gray + 2})`;
        ictx.beginPath();
        ictx.arc(projX[aIdx], projY[aIdx], mr, 0, Math.PI * 2);
        ictx.fill();
      }
    }
  }
  ictx.restore();

  // 5. Pulsatile Ellis III Pericardial Contrast Extravasation Jet during active Perforation
  const perf = sim.complications.perforation;
  if (perf.active && perf.position && (perf.plumeIntensity > 0.03 || perf.extravasationMl > 0.2)) {
    const pp = projectCardiac3DTo2D(perf.position, cam);
    if (pp.visible) {
      ictx.save();
      ictx.globalCompositeOperation = 'multiply';
      const tau = sim.kinematics.cardiacPhase;
      const sysJet = perf.sealed ? 0.15 : tau < 0.34 ? 1.0 : 0.45;
      const baseR = clamp(5 + perf.extravasationMl * 1.8, 6, 38) * (0.85 + 0.25 * sysJet);
      const dens = clamp(
        Math.max(perf.plumeIntensity * 0.78, perf.extravasationMl * 0.08) * (perf.sealed ? 0.45 : 1),
        0.12,
        0.82
      );
      for (let l = 0; l < 6; l++) {
        const ang = l * 1.08 + tau * 0.8;
        const ox = Math.cos(ang) * baseR * (l === 0 ? 0 : 0.46);
        const oy = Math.sin(ang) * baseR * (l === 0 ? 0 : 0.46);
        const lr = baseR * (l === 0 ? 0.72 : 0.54);
        const g = ictx.createRadialGradient(pp.x + ox, pp.y + oy, lr * 0.08, pp.x + ox, pp.y + oy, lr);
        g.addColorStop(0, `rgba(18, 22, 28, ${(dens * (l === 0 ? 0.9 : 0.55)).toFixed(3)})`);
        g.addColorStop(0.65, `rgba(54, 60, 68, ${(dens * 0.35).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ictx.fillStyle = g;
        ictx.beginPath();
        ictx.arc(pp.x + ox, pp.y + oy, lr, 0, Math.PI * 2);
        ictx.fill();
      }
      ictx.restore();
    }
  }

  // Composite the seamless liquid-ink iodine layer ONCE onto the thorax canvas with 'multiply'!
  if (iodineLayer) {
    ictx.restore();
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(iodineLayer.canvas, 0, 0, cam.width, cam.height);
    ctx.restore();
  }

  // 6. ECG-Gated Philips Dynamic Coronary Roadmap (DCR) — Moves live with the 4D beating heart!
  if (sim.fluoroMode === 'roadmap') {
    const rmMap = contrast.roadmapCaptured
      ? contrast.roadmapConcentrations
      : contrast.nodeConcentration;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < n; i++) {
      const node = graph.nodes[ids[i]];
      if (!node || !node.parentId) continue;
      const pIdx = nodeIndexMap.get(node.parentId);
      if (pIdx === undefined || !projVis[i] || !projVis[pIdx]) continue;
      if (node.zone === 'aorta_root') continue;

      const rc = Math.max(rmMap[ids[i]] ?? 0, rmMap[node.parentId] ?? 0, contrast.roadmapCaptured ? 0 : 0.28);
      if (rc <= 0.04) continue;

      const diaPx = Math.max(1.8, (projR[i] + projR[pIdx]) * 1.04);
      ctx.strokeStyle = `rgba(217, 155, 38, ${(clamp(rc, 0.15, 1) * 0.24).toFixed(3)})`;
      ctx.lineWidth = diaPx + 1.8;
      ctx.beginPath();
      ctx.moveTo(projX[pIdx], projY[pIdx]);
      ctx.lineTo(projX[i], projY[i]);
      ctx.stroke();

      ctx.strokeStyle = `rgba(248, 214, 134, ${(clamp(rc, 0.15, 1) * 0.34).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.2, diaPx * 0.72);
      ctx.beginPath();
      ctx.moveTo(projX[pIdx], projY[pIdx]);
      ctx.lineTo(projX[i], projY[i]);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 7. SyncVision IVUS/OCT Pullback Co-Registration Cursor Ring on main monitor
  if (
    (sim.auxPanelMode === 'ivus' || sim.auxPanelMode === 'oct') &&
    lesion.coveredNodeIds.length > 0
  ) {
    const idxFloat = clamp(sim.imagingPullbackFrac, 0, 1) * (lesion.coveredNodeIds.length - 1);
    const nid = lesion.coveredNodeIds[Math.round(idxFloat)];
    const ni = nodeIndexMap.get(nid);
    if (ni !== undefined && projVis[ni]) {
      ctx.save();
      ctx.strokeStyle = sim.auxPanelMode === 'oct' ? 'rgba(217, 155, 38, 0.85)' : 'rgba(82, 153, 211, 0.85)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(projX[ni], projY[ni], Math.max(6, projR[ni] + 4), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }
}

function strokePolyline(
  ctx: CanvasRenderingContext2D,
  pts: Array<{ x: number; y: number }>
): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.stroke();
}

function projectDeviceCurve(
  dev: PciDeviceState,
  cam: CardiacProjectionCamera
): Array<{ x: number; y: number; scale: number }> {
  const out: Array<{ x: number; y: number; scale: number }> = [];
  for (let i = 0; i < dev.curvePoints.length; i++) {
    const p = projectCardiac3DTo2D(dev.curvePoints[i].position, cam);
    if (p.visible) out.push({ x: p.x, y: p.y, scale: p.scalePxPerMm });
  }
  return out;
}

function drawPciDevices(
  ctx: CanvasRenderingContext2D,
  cam: CardiacProjectionCamera,
  sim: CardiacSimulationState
): void {
  const { devices, indeflator, deployedStent, activeDevice } = sim.coaxial;

  // 1. 6F Guiding Catheter (EBU 3.5 / JL4 / JR4) — hollow double-contour radiopaque shaft + dark tip band
  const guide = devices.guide;
  if (guide && guide.inserted && guide.curvePoints.length >= 2) {
    const pts = projectDeviceCurve(guide, cam);
    if (pts.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const odPx = Math.max(3.2, guide.outerDiameterMm * cam.pxPerMmAtIso * 0.92);
      // Outer dark braided wall
      ctx.strokeStyle = 'rgba(18, 22, 28, 0.82)';
      ctx.lineWidth = odPx;
      strokePolyline(ctx, pts);
      // Inner slightly radiolucent hollow catheter bore
      ctx.strokeStyle = 'rgba(128, 136, 146, 0.42)';
      ctx.lineWidth = Math.max(1.1, odPx * 0.44);
      strokePolyline(ctx, pts);
      // Pitch-black distal platinum tip marker band
      const tip = pts[pts.length - 1];
      const prev = pts[pts.length - 2];
      const dx = tip.x - prev.x;
      const dy = tip.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      ctx.strokeStyle = '#07090d';
      ctx.lineWidth = odPx * 1.06;
      ctx.beginPath();
      ctx.moveTo(tip.x - (dx / len) * 4.0, tip.y - (dy / len) * 4.0);
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 2. Deployed DES Stent — authentic gossamer-faint CoCr struts (crystal clear inside StentBoost Live!)
  if (deployedStent && deployedStent.present && deployedStent.curvePoints.length >= 2) {
    const sp: Array<{ x: number; y: number; scale: number }> = [];
    for (let i = 0; i < deployedStent.curvePoints.length; i++) {
      const p = projectCardiac3DTo2D(deployedStent.curvePoints[i], cam);
      if (p.visible) sp.push({ x: p.x, y: p.y, scale: p.scalePxPerMm });
    }
    if (sp.length >= 2) {
      ctx.save();
      const radMm = deployedStent.currentDiameterMm * 0.5;
      const up: Array<{ x: number; y: number }> = [];
      const lo: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < sp.length; i++) {
        const a = sp[Math.max(0, i - 1)];
        const b = sp[Math.min(sp.length - 1, i + 1)];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const l = Math.hypot(dx, dy) || 1;
        const nx = -dy / l;
        const ny = dx / l;
        // Slight central waist if under-expanded on calcific plaque
        const f = i / Math.max(1, sp.length - 1);
        const midFactor = Math.sin(f * Math.PI);
        const waist =
          !deployedStent.calciumFractured && deployedStent.expansionPct < 84
            ? 1 - (1 - deployedStent.expansionPct / 100) * 0.55 * midFactor
            : 1;
        const rPx = Math.max(2.0, radMm * waist * sp[i].scale);
        up.push({ x: sp[i].x + nx * rPx, y: sp[i].y + ny * rPx });
        lo.push({ x: sp[i].x - nx * rPx, y: sp[i].y - ny * rPx });
      }
      // Subtle metallic strut cross-hatching (realistic ~0.18 alpha on native fluoro)
      ctx.strokeStyle = 'rgba(14, 18, 24, 0.22)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      for (let i = 0; i < sp.length - 1; i++) {
        ctx.moveTo(up[i].x, up[i].y);
        ctx.lineTo(lo[i + 1].x, lo[i + 1].y);
        ctx.moveTo(lo[i].x, lo[i].y);
        ctx.lineTo(up[i + 1].x, up[i + 1].y);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(16, 20, 28, 0.26)';
      ctx.lineWidth = 0.85;
      strokePolyline(ctx, up);
      strokePolyline(ctx, lo);
      ctx.restore();
    }
  }

  // 3. 0.014" Coronary Guidewire — faint stainless shaft, dark Pt-W distal 3 cm coil + unified lumen-safe J-tip
  const wire = devices.wire;
  if (wire && wire.inserted && wire.curvePoints.length >= 2) {
    const pts = projectDeviceCurve(wire, cam);
    if (pts.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // Faint stainless steel proximal shaft
      ctx.strokeStyle = 'rgba(26, 32, 40, 0.44)';
      ctx.lineWidth = 0.9;
      strokePolyline(ctx, pts);

      // Dark high-Z platinum-tungsten distal 30 mm spring coil
      const cp = wire.curvePoints;
      const distalPts: Array<{ x: number; y: number }> = [];
      let acc = 0;
      for (let i = cp.length - 1; i >= 0; i--) {
        const p = projectCardiac3DTo2D(cp[i].position, cam);
        if (p.visible) distalPts.push({ x: p.x, y: p.y });
        if (i > 0) {
          acc += Math.hypot(
            cp[i].position.x - cp[i - 1].position.x,
            cp[i].position.y - cp[i - 1].position.y,
            cp[i].position.z - cp[i - 1].position.z
          );
          if (acc >= 30) break;
        }
      }
      if (distalPts.length >= 2) {
        ctx.strokeStyle = 'rgba(8, 10, 14, 0.90)';
        ctx.lineWidth = 1.5;
        strokePolyline(ctx, distalPts);
      }

      // Single-source lumen-clamped elastic J-tip (`wire.jTipPoints`)
      const j2d: Array<{ x: number; y: number }> = [];
      if (wire.jTipPoints && wire.jTipPoints.length >= 2) {
        for (let k = 0; k < wire.jTipPoints.length; k++) {
          const pj = projectCardiac3DTo2D(wire.jTipPoints[k], cam);
          if (pj.visible) j2d.push({ x: pj.x, y: pj.y });
        }
      } else {
        // Tight lumen-clamped fallback when physics jTipPoints are absent
        const tipCp = cp[cp.length - 1];
        const prevCp = cp[cp.length - 2];
        const t = normalize3({
          x: tipCp.position.x - prevCp.position.x,
          y: tipCp.position.y - prevCp.position.y,
          z: tipCp.position.z - prevCp.position.z,
        });
        const refVec: Vec3 = Math.abs(t.y) < 0.88 ? { x: 0, y: -1, z: 0 } : { x: 1, y: 0, z: 0 };
        const n1 = normalize3(cross3(refVec, t));
        const n2 = normalize3(cross3(t, n1));
        const rad = ((wire.distalTorqueDeg ?? wire.torqueDeg) * Math.PI) / 180;
        const bend: Vec3 = {
          x: n1.x * Math.cos(rad) + n2.x * Math.sin(rad),
          y: n1.y * Math.cos(rad) + n2.y * Math.sin(rad),
          z: n1.z * Math.cos(rad) + n2.z * Math.sin(rad),
        };
        const maxLat = Math.min(0.95, Math.max(0.42, tipCp.radiusMm * 0.62));
        for (let k = 0; k <= 6; k++) {
          const u = k / 6;
          const fwd = 2.6 * (u - 0.14 * u * u * u);
          const lat = maxLat * u * u;
          const pj = projectCardiac3DTo2D(
            {
              x: tipCp.position.x + t.x * fwd + bend.x * lat,
              y: tipCp.position.y + t.y * fwd + bend.y * lat,
              z: tipCp.position.z + t.z * fwd + bend.z * lat,
            },
            cam
          );
          if (pj.visible) j2d.push({ x: pj.x, y: pj.y });
        }
      }

      if (j2d.length >= 2) {
        ctx.strokeStyle = '#06080c';
        ctx.lineWidth = 1.75;
        strokePolyline(ctx, j2d);
        const end = j2d[j2d.length - 1];
        ctx.fillStyle = '#04060a';
        ctx.beginPath();
        ctx.arc(end.x, end.y, 1.35, 0, Math.PI * 2);
        ctx.fill();
        if (activeDevice === 'wire' && !sim.examMode) {
          ctx.strokeStyle = 'rgba(217, 155, 38, 0.58)';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.arc(end.x, end.y, 4.4, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  // 4. Rapid-Exchange Balloon / DES Delivery System / NC Post-Dil Balloon
  const balloonIds: Array<'balloon' | 'stent' | 'nc_balloon'> = ['balloon', 'stent', 'nc_balloon'];
  for (const bid of balloonIds) {
    const dev = devices[bid];
    if (!dev || !dev.inserted || dev.curvePoints.length < 2) continue;

    // Subtle hypo-tube shaft
    const pts = projectDeviceCurve(dev, cam);
    if (pts.length >= 2) {
      ctx.save();
      ctx.strokeStyle = 'rgba(26, 32, 40, 0.34)';
      ctx.lineWidth = 1.15;
      strokePolyline(ctx, pts);

      // Twin radiopaque Pt-Ir balloon markers
      const proxPos = dev.markerProxPos ?? dev.curvePoints[Math.max(0, dev.curvePoints.length - 7)].position;
      const distPos = dev.markerDistPos ?? dev.curvePoints[dev.curvePoints.length - 1].position;
      const mProx = projectCardiac3DTo2D(proxPos, cam);
      const mDist = projectCardiac3DTo2D(distPos, cam);

      // Inflating 50/50 contrast-saline balloon silhouette with calcific hourglass dog-boning!
      const isInflating = indeflator.connectedDevice === bid && indeflator.pressureAtm > 0.5;
      if (isInflating && mProx.visible && mDist.visible) {
        const dx = mDist.x - mProx.x;
        const dy = mDist.y - mProx.y;
        const segLen = Math.hypot(dx, dy);
        if (segLen > 3) {
          const ux = dx / segLen;
          const uy = dy / segLen;
          const nx = -uy;
          const ny = ux;
          const avgScale = (mProx.scalePxPerMm + mDist.scalePxPerMm) * 0.5;
          const fullRadPx = Math.max(2.6, (indeflator.inflatedDiameterMm * 0.5) * avgScale);
          const dogBone = clamp(indeflator.dogBoning, 0, 1);

          const steps = 16;
          ctx.save();
          ctx.globalCompositeOperation = 'multiply';
          ctx.beginPath();
          for (let s = 0; s <= steps; s++) {
            const f = s / steps;
            const shoulder = Math.min(1, Math.sin(f * Math.PI) * 3.2);
            // Hourglass calcific waist pinch at center + subtle flared shoulders when dogBoning > 0
            const waistDip = dogBone * 0.48 * Math.exp(-Math.pow((f - 0.5) / 0.18, 2));
            const flare = dogBone * 0.14 * Math.sin(f * Math.PI * 2) * Math.sin(f * Math.PI * 2);
            const r = fullRadPx * shoulder * clamp(1 - waistDip + flare, 0.36, 1.2);
            const px = mProx.x + ux * (f * segLen) + nx * r;
            const py = mProx.y + uy * (f * segLen) + ny * r;
            if (s === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          for (let s = steps; s >= 0; s--) {
            const f = s / steps;
            const shoulder = Math.min(1, Math.sin(f * Math.PI) * 3.2);
            const waistDip = dogBone * 0.48 * Math.exp(-Math.pow((f - 0.5) / 0.18, 2));
            const flare = dogBone * 0.14 * Math.sin(f * Math.PI * 2) * Math.sin(f * Math.PI * 2);
            const r = fullRadPx * shoulder * clamp(1 - waistDip + flare, 0.36, 1.2);
            const px = mProx.x + ux * (f * segLen) - nx * r;
            const py = mProx.y + uy * (f * segLen) - ny * r;
            ctx.lineTo(px, py);
          }
          ctx.closePath();
          // 50/50 contrast-saline gray attenuation
          const op = clamp(0.32 + (indeflator.pressureAtm / 20) * 0.28, 0.30, 0.62);
          ctx.fillStyle = `rgba(56, 64, 74, ${op.toFixed(3)})`;
          ctx.fill();
          ctx.strokeStyle = 'rgba(20, 26, 34, 0.55)';
          ctx.lineWidth = 1.0;
          ctx.stroke();
          ctx.restore();
        }
      }

      // Crisp pitch-black Pt-Ir twin marker dots (the single darkest landmarks on cardiac fluoro!)
      ctx.fillStyle = '#030508';
      for (const mk of [mProx, mDist]) {
        if (!mk.visible) continue;
        ctx.beginPath();
        ctx.arc(mk.x, mk.y, 2.25, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
}

function drawFluoroPinsAndLandingZones(
  ctx: CanvasRenderingContext2D,
  cam: CardiacProjectionCamera,
  cardiacCase: CardiacCase,
  sim: CardiacSimulationState,
  options: ThoracicOverlayOptions
): void {
  if (!options.showPins || sim.examMode) return;
  const graph = cardiacCase.graph;
  const ids = graph.orderedNodeIds;
  const nodeIndex = new Map<string, number>();
  for (let i = 0; i < ids.length; i++) nodeIndex.set(ids[i], i);
  const contacts = sim.kinematics.wallContacts ?? [];

  const getProj = (nodeId: string | undefined) => {
    if (!nodeId) return null;
    const idx = nodeIndex.get(nodeId);
    if (idx === undefined || !graph.nodes[nodeId]) return null;
    const { pos, radius } = getLiveNodePosition(graph, sim, idx, nodeId, contacts);
    const pr = projectCardiac3DTo2D(pos, cam);
    if (!pr.visible) return null;
    return { pr, radiusPx: Math.max(4, radius * pr.scalePxPerMm), node: graph.nodes[nodeId] };
  };

  ctx.save();

  // Collect all fluoro tags (Prox/Dist LZ + Callout Pins) for clean de-overlapping & edge clamping
  const placedTags: Array<{
    ax: number;
    ay: number;
    cx: number;
    cy: number;
    w: number;
    h: number;
    label: string;
    color: string;
    drawDot: boolean;
  }> = [];

  // 1. Crisp perpendicular Prox LZ / Dist LZ radiographic brackets
  const qca = (options.lesionAnnotation ?? cardiacCase.lesionAnnotation)?.qca;
  const drawLzBracket = (nodeId: string | undefined, label: string, strokeColor: string) => {
    const info = getProj(nodeId);
    if (!info) return;
    const pNode = info.node.parentId ? getProj(info.node.parentId) : null;
    const cId = info.node.childrenIds.find((cid) => nodeIndex.has(cid));
    const cNode = cId ? getProj(cId) : null;
    const ax = (cNode?.pr.x ?? info.pr.x) - (pNode?.pr.x ?? info.pr.x);
    const ay = (cNode?.pr.y ?? info.pr.y) - (pNode?.pr.y ?? info.pr.y);
    const al = Math.hypot(ax, ay) || 1;
    // Normal perpendicular to projected arterial axis
    const nx = -ay / al;
    const ny = ax / al;
    const halfLen = clamp(info.radiusPx + 5, 7, 18);

    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(info.pr.x - nx * halfLen, info.pr.y - ny * halfLen);
    ctx.lineTo(info.pr.x + nx * halfLen, info.pr.y + ny * halfLen);
    ctx.stroke();

    ctx.font = '600 8.5px ui-monospace, monospace';
    const tw = ctx.measureText ? ctx.measureText(label).width : label.length * 5.2;
    const pillW = tw + 8;
    const pillH = 14;
    placedTags.push({
      ax: info.pr.x + nx * halfLen,
      ay: info.pr.y + ny * halfLen,
      cx: info.pr.x + nx * (halfLen + 18),
      cy: info.pr.y + ny * (halfLen + 14),
      w: pillW,
      h: pillH,
      label,
      color: strokeColor,
      drawDot: false,
    });
  };

  if (qca) {
    drawLzBracket(qca.landingZoneProxNodeId, 'Prox LZ', '#34d399');
    drawLzBracket(qca.landingZoneDistNodeId, 'Dist LZ', '#5299d3');
  }

  // 2. Color-coded 4D AnatomicalCalloutPin markers (skipping duplicate landing_prox/dist brackets)
  const pins = (options.calloutPins ?? cardiacCase.calloutPins ?? []).filter(
    (p) => !qca || (p.kind !== 'landing_prox' && p.kind !== 'landing_dist')
  );
  for (let i = 0; i < pins.length && i < 5; i++) {
    const pin = pins[i];
    const info = getProj(pin.nodeId);
    if (!info) continue;
    const color =
      pin.severity === 'hazard'
        ? '#f87171'
        : pin.severity === 'caution'
        ? '#f5ce7a'
        : '#7cc4fa';

    ctx.font = '600 8.5px ui-monospace, monospace';
    const tw = ctx.measureText ? ctx.measureText(pin.shortLabel).width : pin.shortLabel.length * 5.2;
    const pillW = tw + 8;
    const pillH = 14;
    const offsetY = info.pr.y < 66 ? 18 : -16;
    const offsetX = info.pr.x > cam.width * 0.72 ? -pillW * 0.5 - 12 : pillW * 0.5 + 12;
    placedTags.push({
      ax: info.pr.x,
      ay: info.pr.y,
      cx: info.pr.x + offsetX,
      cy: info.pr.y + offsetY,
      w: pillW,
      h: pillH,
      label: pin.shortLabel,
      color,
      drawDot: true,
    });
  }

  // 3. Iterative box de-collision & strict margin clamping ([halfW+10, width-halfW-10], [36, height-34])
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 0; i < placedTags.length; i++) {
      for (let j = i + 1; j < placedTags.length; j++) {
        const a = placedTags[i];
        const b = placedTags[j];
        const minDx = (a.w + b.w) * 0.5 + 6;
        const minDy = (a.h + b.h) * 0.5 + 4;
        const dx = b.cx - a.cx;
        const dy = b.cy - a.cy;
        const ovX = minDx - Math.abs(dx);
        const ovY = minDy - Math.abs(dy);
        if (ovX > 0 && ovY > 0) {
          const dirY = dy === 0 ? 1 : dy > 0 ? 1 : -1;
          a.cy -= dirY * ovY * 0.55;
          b.cy += dirY * ovY * 0.55;
        }
      }
    }
    for (let i = 0; i < placedTags.length; i++) {
      const t = placedTags[i];
      const halfW = t.w * 0.5;
      const halfH = t.h * 0.5;
      // Keep clear of top-left/top-right fluoro HUD bands (y >= 46 if near top corners, else >= 28 + halfH)
      const nearTopHud = t.cx - halfW < 230 || t.cx + halfW > cam.width - 150;
      const minY = (nearTopHud ? 54 : 28) + halfH;
      const maxY = cam.height - 28 - halfH;
      t.cx = clamp(t.cx, halfW + 10, Math.max(halfW + 10, cam.width - halfW - 10));
      t.cy = clamp(t.cy, minY, Math.max(minY, maxY));
    }
  }

  // 4. Draw exact vessel anchor dots, subtle 1px leader lines & cleanly clamped scrimmed pills
  ctx.font = '600 8.5px ui-monospace, monospace';
  for (let i = 0; i < placedTags.length; i++) {
    const t = placedTags[i];
    const bx = t.cx - t.w * 0.5;
    const by = t.cy - t.h * 0.5;

    // Leader line from true 4D vessel point to nearest horizontal edge of clamped pill
    const targetX = clamp(t.ax, bx, bx + t.w);
    const targetY = clamp(t.ay, by, by + t.h);
    ctx.strokeStyle = t.color;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(t.ax, t.ay);
    ctx.lineTo(targetX, targetY);
    ctx.stroke();

    if (t.drawDot) {
      ctx.fillStyle = t.color;
      ctx.beginPath();
      ctx.arc(t.ax, t.ay, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(9, 12, 16, 0.92)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(9, 12, 16, 0.88)';
    ctx.fillRect(bx, by, t.w, t.h);
    ctx.strokeStyle = t.color;
    ctx.lineWidth = 0.9;
    ctx.strokeRect(bx, by, t.w, t.h);
    ctx.fillStyle = t.color;
    ctx.fillText(t.label, bx + 4, by + 10);
  }

  ctx.restore();
}

// ============================================================================
// Main Entrypoint: Render One Complete 4D Cardiac Fluoroscopy / Cine Frame
// ============================================================================

let noiseFrameCounter = 0;

export function renderThoracicFluoroFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cardiacCase: CardiacCase,
  simState: CardiacSimulationState,
  options?: ThoracicOverlayOptions
): ThoracicRenderResult {
  const safeW = Math.max(120, Math.round(width));
  const safeH = Math.max(120, Math.round(height));
  const cam = createCardiacCamera(simState.cArm, safeW, safeH);
  const aec = computeCardiacAec(simState);
  const isCine = simState.fluoroMode === 'cine' || simState.contrast.cineActive;
  const liveXray = simState.fluoroPedalDown || simState.contrast.injecting || isCine;

  if (liveXray) {
    noiseFrameCounter = (noiseFrameCounter + 1) % 10000;
  }

  let gpuActive = false;
  const glCtx = initGlThorax();
  if (glCtx) {
    const { canvas, gl, program, vao, uniforms } = glCtx;
    // Smart render scale (~0.72x capped at 680px) keeps real-time ray-marching silky 60 FPS even on SwiftShader!
    const rw = Math.min(680, Math.max(240, Math.round(safeW * 0.72)));
    const rh = Math.min(540, Math.max(200, Math.round(safeH * 0.72)));
    if (canvas.width !== rw || canvas.height !== rh) {
      canvas.width = rw;
      canvas.height = rh;
    }

    const scaleRatio = rw / safeW;
    const stemiAkinesia =
      simState.lesion.percentDiameterStenosis >= 90 && !simState.lesion.stented ? 0.82 : 0.0;

    gl.viewport(0, 0, rw, rh);
    gl.useProgram(program);
    if (vao) gl.bindVertexArray(vao);

    gl.uniform2f(uniforms.uRes, rw, rh);
    gl.uniform3f(uniforms.uSrc, cam.sourcePos.x, cam.sourcePos.y, cam.sourcePos.z);
    gl.uniform3f(uniforms.uIso, cam.isoCenter.x, cam.isoCenter.y, cam.isoCenter.z);
    gl.uniform3f(uniforms.uAxU, cam.axisU.x, cam.axisU.y, cam.axisU.z);
    gl.uniform3f(uniforms.uAxV, cam.axisV.x, cam.axisV.y, cam.axisV.z);
    gl.uniform3f(uniforms.uBeamDir, cam.beamDir.x, cam.beamDir.y, cam.beamDir.z);
    gl.uniform1f(uniforms.uSod, cam.sodMm);
    gl.uniform1f(uniforms.uPxPerMm, cam.pxPerMmAtIso * scaleRatio);
    gl.uniform1f(uniforms.uCardiacPhase, simState.kinematics.cardiacPhase);
    gl.uniform1f(uniforms.uRespPhase, simState.kinematics.respPhase);
    gl.uniform1f(uniforms.uBreathHold, simState.kinematics.breathHoldActive ? 1.0 : 0.0);
    gl.uniform1f(uniforms.uStemiAkinesia, stemiAkinesia);
    gl.uniform1f(uniforms.uIsCine, isCine ? 1.0 : 0.0);
    gl.uniform1f(uniforms.uLiveXray, liveXray ? 1.0 : 0.0);
    gl.uniform1f(uniforms.uNoiseSeed, noiseFrameCounter);
    gl.uniform1f(uniforms.uColX, simState.cArm.collimationX);
    gl.uniform1f(uniforms.uColY, simState.cArm.collimationY);
    gl.uniform1f(uniforms.uKvNorm, aec.kvNorm);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (vao) gl.bindVertexArray(null);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(canvas, 0, 0, rw, rh, 0, 0, safeW, safeH);
    ctx.restore();
    gpuActive = true;
  } else {
    renderThoraxCanvas2DFallback(ctx, safeW, safeH, cam, simState);
  }

  // Clip coronary contrast & radiopaque PCI hardware cleanly inside the collimation aperture
  const colX = clamp(simState.cArm.collimationX, 0, 0.42) * safeW;
  const colY = clamp(simState.cArm.collimationY, 0, 0.42) * safeH;
  ctx.save();
  if (colX > 0.5 || colY > 0.5) {
    ctx.beginPath();
    ctx.rect(colX, colY, Math.max(1, safeW - colX * 2), Math.max(1, safeH - colY * 2));
    ctx.clip();
  }

  drawCoronaryTreeAndContrast(ctx, cam, cardiacCase, simState);
  drawPciDevices(ctx, cam, simState);
  if (options?.showPins && !simState.examMode) {
    drawFluoroPinsAndLandingZones(ctx, cam, cardiacCase, simState, options);
  }

  ctx.restore();

  return {
    kVp: Math.round(aec.kVp),
    mA: Math.round(aec.mA),
    gpuActive,
  };
}
