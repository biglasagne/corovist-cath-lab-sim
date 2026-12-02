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
import {
  ensureRealThoraxCtLoaded,
  getRealThoraxCtVolume,
} from './realThoraxCtVolume';

export interface ThoracicRenderResult {
  kVp: number;
  mA: number;
  gpuActive: boolean;
  realCtActive: boolean;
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
precision highp sampler3D;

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
uniform sampler3D uCtVol;
uniform float uHasRealCt;
uniform vec3 uCtMinMm;
uniform vec3 uCtMaxMm;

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

vec2 intersectAabb(vec3 ro, vec3 rd, vec3 bMin, vec3 bMax) {
  vec3 safeDir = mix(rd, vec3(1e-6), lessThan(abs(rd), vec3(1e-6)));
  vec3 invD = 1.0 / safeDir;
  vec3 t0 = (bMin - ro) * invD;
  vec3 t1 = (bMax - ro) * invD;
  vec3 tSmall = min(t0, t1);
  vec3 tBig = max(t0, t1);
  float tNear = max(max(tSmall.x, tSmall.y), tSmall.z);
  float tFar = min(min(tBig.x, tBig.y), tBig.z);
  return vec2(tNear, tFar);
}

void main() {
  // gl_FragCoord.y is bottom-up; convert to top-down pixel coordinates matching Canvas2D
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
  float kvNorm = clamp(uKvNorm, 0.0, 1.0);
  float lum = 0.5;

  if (uHasRealCt > 0.5) {
    // =========================================================================
    // TRUE 3D REAL HUMAN CT DRR RAY-MARCH (3D Slicer CT-chest, 144x128x128 RG8)
    //   96-step jittered polychromatic Beer-Lambert integral + 4D cardiac warp
    //   + 0.25 Hz respiratory diaphragm glide (frozen cleanly on Breath-Hold)
    // =========================================================================
    vec2 hit = intersectAabb(uSrc, rayDir, uCtMinMm, uCtMaxMm);
    float tEnter = max(0.0, hit.x);
    float tExit = hit.y;

    float tauSoft = 0.0;
    float tauBone = 0.0;

    if (tExit > tEnter + 1.0) {
      const int CT_STEPS = 96;
      float dt = (tExit - tEnter) / float(CT_STEPS);
      // Static interleaved gradient noise jitter eliminates slicing rings without LIH shimmer
      float jitter = fract(52.9829189 * fract(dot(floor(pxTopDown), vec2(0.06711056, 0.00583715))));
      vec3 invSpan = 1.0 / max(vec3(1.0), uCtMaxMm - uCtMinMm);

      // 4D cardiac contraction center & ellipsoid aligned to real CT LV/heart bulk
      vec3 hCtr = vec3(28.0, -28.0, -22.0);
      vec3 hInvRad = 1.0 / vec3(62.0, 56.0, 58.0);
      float lvContract = sCont * (1.0 - 0.50 * clamp(uStemiAkinesia, 0.0, 1.0));
      float respAmpZ = 8.5 * sResp;
      float respAmpY = 1.6 * sResp;

      for (int i = 0; i < CT_STEPS; i++) {
        float t = tEnter + (float(i) + jitter) * dt;
        vec3 p = uSrc + rayDir * t;
        vec3 pSample = p;

        // 1. 0.25 Hz respiratory diaphragm glide below Z < 10 mm (inverse warp: +Z shifts visual dome DOWN)
        if (sResp > 0.001) {
          float respMask = smoothstep(42.0, -38.0, p.z);
          pSample.z += respAmpZ * respMask;
          pSample.y += respAmpY * respMask;
        }

        // 2. 4D systolic cardiac contraction inside real CT heart (inverse radial warp shrinks heart inward)
        if (lvContract > 0.001) {
          vec3 dH = pSample - hCtr;
          vec3 dHn = dH * hInvRad;
          float hD2 = dot(dHn, dHn);
          if (hD2 < 1.32) {
            float heartW = smoothstep(1.32, 0.18, hD2);
            float shrink = 0.11 * lvContract * heartW;
            pSample += dH * shrink;
          }
        }

        vec3 uvw = (pSample - uCtMinMm) * invSpan;
        if (all(greaterThanEqual(uvw, vec3(0.0))) && all(lessThanEqual(uvw, vec3(1.0)))) {
          vec2 ct = texture(uCtVol, uvw).rg;
          tauSoft += ct.r * dt;
          tauBone += ct.g * dt;
        }
      }
    }

    // Polychromatic kVp-dependent attenuation & Philips ClarityIQ / Siemens OPTIQ AEC LUT
    float kvHardening = mix(1.12, 0.84, kvNorm);
    float atten = tauSoft * 0.0112 + tauBone * (0.056 * kvHardening);
    float aecShift = kvNorm * 0.48;
    float loAtten = 0.50 + aecShift * 0.40;
    float hiAtten = 3.45 + aecShift * 1.15;
    float normAtten = clamp((atten - loAtten) / max(0.5, hiAtten - loAtten), 0.0, 1.0);
    // Textbook cath-lab dynamic range: aerated lungs ~0.77, ribs ~0.69, LV shadow ~0.45, spine ~0.27
    lum = mix(0.87, 0.14, pow(normAtten, 0.90));
  } else {
    // =========================================================================
    // Instant <300ms Procedural 4D Thorax Fallback (while real CT streams in)
    // =========================================================================
    float respDz = -7.8 * sResp;
    float respDy = -2.0 * sResp;
    float lvContract = sCont * (1.0 - 0.55 * clamp(uStemiAkinesia, 0.0, 1.0));

    float tMid = dot(uIso - uSrc, rayDir);
    const int STEPS = 30;
    float slabHalf = 148.0;
    float tStart = tMid - slabHalf;
    float dt = (slabHalf * 2.0) / float(STEPS);

    float tauSoft = 0.0;
    float tauBone = 0.0;

    vec3 heartCtr = vec3(19.0 - 3.6 * lvContract, -17.0 + respDy + 2.2 * lvContract, -27.0 + respDz + 2.5 * sCont);
    vec3 heartRad = vec3(53.0 - 5.2 * lvContract, 44.0 - 3.5 * lvContract, 55.0 - 3.0 * sCont);
    vec3 lungL = vec3(66.0, 8.0, 10.0 + respDz * 0.35);
    vec3 lungR = vec3(-66.0, 8.0, 16.0 + respDz * 0.35);
    vec3 lungRad = vec3(54.0, 74.0, 108.0);
    vec2 ribCageXY = vec2(126.0, 96.0);

    for (int i = 0; i < STEPS; i++) {
      float t = tStart + (float(i) + 0.5) * dt;
      vec3 p = uSrc + rayDir * t;

      vec2 bodyN = vec2(p.x / 158.0, (p.y - 12.0) / 112.0);
      float bodyD2 = dot(bodyN, bodyN);
      if (bodyD2 > 1.05) continue;
      float inBody = smoothstep(1.05, 0.88, bodyD2);
      float muSoft = 0.0046 * inBody;

      vec3 dL = (p - lungL) / lungRad;
      vec3 dR = (p - lungR) / lungRad;
      float inLungL = smoothstep(1.06, 0.68, dot(dL, dL));
      float inLungR = smoothstep(1.06, 0.68, dot(dR, dR));
      float lungMask = max(inLungL, inLungR);
      muSoft = mix(muSoft, 0.00125, lungMask * 0.84);

      float hilarDist = length(vec2(abs(p.x) - 34.0, p.z - 8.0)) + abs(p.y - 10.0) * 0.4;
      float hilar = exp(-hilarDist * 0.038) * lungMask;
      muSoft += 0.0014 * hilar;

      vec3 hp = p - heartCtr;
      vec3 hRot = vec3(
        hp.x * 0.90 + hp.z * 0.43,
        hp.y,
        -hp.x * 0.43 + hp.z * 0.90
      );
      float heartD2 = dot(hRot / heartRad, hRot / heartRad);
      float inHeart = smoothstep(1.12, 0.72, heartD2);

      vec3 archP = (p - vec3(4.0, 2.0, 38.0 + respDz * 0.25)) / vec3(24.0, 22.0, 34.0);
      float inArch = smoothstep(1.08, 0.62, dot(archP, archP));
      float descD = length(vec2(p.x - 16.0, p.y - 54.0));
      float inDesc = smoothstep(17.0, 9.0, descD) * smoothstep(55.0, 25.0, p.z);
      float cardioMask = max(inHeart, max(inArch * 0.82, inDesc * 0.65));
      muSoft += 0.0044 * cardioMask;

      float domeBaseZ = -70.0 + respDz + (p.x < 0.0 ? 8.5 : -2.5);
      float domeCurve = -0.0026 * pow(abs(p.x) - 42.0, 2.0) - 0.0032 * pow(p.y - 20.0, 2.0);
      float diaphZ = domeBaseZ + domeCurve;
      float belowDiaph = smoothstep(diaphZ + 9.0, diaphZ - 11.0, p.z);
      muSoft += 0.0066 * belowDiaph * inBody;

      float spineX = (p.x + 4.0) / 18.5;
      float spineY = (p.y - 84.0) / 17.5;
      float spineR2 = spineX * spineX + spineY * spineY;
      float inSpineBody = smoothstep(1.12, 0.52, spineR2);
      if (inSpineBody > 0.005) {
        float zMod = fract((p.z + 180.0) / 26.0);
        float discGap = smoothstep(0.03, 0.12, zMod) * smoothstep(0.97, 0.88, zMod);
        float endplate = (exp(-pow((zMod - 0.14) / 0.045, 2.0)) + exp(-pow((zMod - 0.86) / 0.045, 2.0))) * 0.45;
        float pedicle = smoothstep(0.55, 0.18, length(vec2(abs(p.x + 4.0) - 13.5, (zMod - 0.5) * 26.0)) / 9.0)
                      * smoothstep(14.0, 5.0, abs(p.y - 98.0));
        tauBone += (0.0072 * inSpineBody * (0.28 + 0.72 * discGap + endplate) + 0.0034 * pedicle) * dt;
      }

      vec2 ribN = vec2(p.x / ribCageXY.x, (p.y - 10.0) / ribCageXY.y);
      float ribShell = abs(length(ribN) - 1.0);
      if (ribShell < 0.095 && p.z > -115.0 && p.z < 120.0) {
        float ribWall = smoothstep(0.095, 0.022, ribShell);
        float slopeZ = p.z - respDz * 0.42 + (p.y - 10.0) * 0.24 - abs(p.x) * 0.05;
        float ribPhase = fract((slopeZ + 220.0) / 25.5);
        float ribBand = exp(-pow((ribPhase - 0.5) / 0.135, 2.0));
        float sternalGap = smoothstep(12.0, 26.0, abs(p.x)) + smoothstep(-20.0, 20.0, p.y);
        float postBoost = mix(0.52, 1.08, smoothstep(-75.0, 75.0, p.y));
        tauBone += 0.0044 * ribWall * ribBand * postBoost * clamp(sternalGap, 0.2, 1.0) * dt;
      }

      tauSoft += muSoft * dt;
    }

    float kvHardening = mix(1.08, 0.86, kvNorm);
    float atten = tauSoft * 0.88 + tauBone * (1.22 * kvHardening);
    float trans = exp(-atten);
    lum = pow(clamp(trans * 1.18, 0.04, 0.96), 0.74);
  }

  // Subtle translucent lung-field wedge equalization + anode heel effect
  vec2 centered = (pxTopDown / uRes) * 2.0 - 1.0;
  float r2 = dot(centered, centered);
  float wedge = 1.0 - 0.10 * smoothstep(0.42, 1.25, r2);
  float heel = 1.0 - 0.028 * centered.y;
  lum = clamp(lum * wedge * heel, 0.07, 0.88);

  // Two-scale signal-dependent Poisson CsI quantum mottle
  // 7.5 fps Fluoro has noticeably richer low-dose mottle; 15 fps Cine is silky fine diagnostic grain
  vec2 seedOff = vec2(uNoiseSeed * 17.31, uNoiseSeed * 31.17);
  float nFine = hash12(floor(pxTopDown) + seedOff) - 0.5;
  float nCoarse = hash12(floor(pxTopDown * 0.5) + seedOff * 1.7) - 0.5;
  float doseNoise = mix(0.052, 0.017, uIsCine) * mix(0.55, 1.0, uLiveXray);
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
  ctTex: WebGLTexture | null;
  ctUploaded: boolean;
  ctMinMm: [number, number, number];
  ctMaxMm: [number, number, number];
}

let cachedGl: GlThoraxContext | null = null;
let glInitAttempted = false;

function maybeUploadRealCtTexture(ctx: GlThoraxContext): boolean {
  if (ctx.ctUploaded) return true;
  if (!ctx.ctTex) return false;
  const vol = getRealThoraxCtVolume();
  if (!vol) return false;

  const { gl } = ctx;
  const [w, h, d] = vol.meta.dims;
  try {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, ctx.ctTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RG8,
      w,
      h,
      d,
      0,
      gl.RG,
      gl.UNSIGNED_BYTE,
      vol.rg8
    );
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    ctx.ctMinMm = [vol.meta.minMm[0], vol.meta.minMm[1], vol.meta.minMm[2]];
    ctx.ctMaxMm = [vol.meta.maxMm[0], vol.meta.maxMm[1], vol.meta.maxMm[2]];
    ctx.ctUploaded = true;
    return true;
  } catch {
    return false;
  }
}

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
      'uCtVol',
      'uHasRealCt',
      'uCtMinMm',
      'uCtMaxMm',
    ];
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    for (const name of uNames) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }

    // Allocate a valid 1x1x1 dummy RG8 3D texture immediately so sampler3D is always complete
    const ctTex = gl.createTexture();
    if (ctTex) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_3D, ctTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
      gl.texImage3D(
        gl.TEXTURE_3D,
        0,
        gl.RG8,
        1,
        1,
        1,
        0,
        gl.RG,
        gl.UNSIGNED_BYTE,
        new Uint8Array([0, 0])
      );
    }

    cachedGl = {
      canvas,
      gl,
      program,
      vao,
      uniforms,
      ctTex,
      ctUploaded: false,
      ctMinMm: [-185, -150, -175],
      ctMaxMm: [185, 165, 155],
    };

    // Kick off async background streaming of the real human thorax CT volume
    ensureRealThoraxCtLoaded();
    maybeUploadRealCtTexture(cachedGl);
    return cachedGl;
  } catch {
    return null;
  }
}

export function isWebGlThoracicActive(): boolean {
  return initGlThorax() !== null;
}

export function isRealCtDrrActive(): boolean {
  const glCtx = initGlThorax();
  if (!glCtx) return false;
  return maybeUploadRealCtTexture(glCtx);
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
  //    C2-smooth Catmull-Rom cubic Bezier curves eliminate polygonal facets & joint dot-beading!
  //    Wide aneurysms (Kawasaki r <= 11 mm) & abrupt caliber transitions use 3-substep tapered capsules.
  const primaryChildIdx = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const node = graph.nodes[ids[i]];
    if (!node || node.zone === 'aorta_root') continue;
    let bestC = -1;
    let bestR = -1;
    for (let k = 0; k < node.childrenIds.length; k++) {
      const cid = node.childrenIds[k];
      const ci = nodeIndexMap.get(cid);
      if (ci === undefined || !projVis[ci]) continue;
      const cn = graph.nodes[cid];
      if (!cn || cn.zone === 'aorta_root') continue;
      if (cn.radius > bestR) {
        bestR = cn.radius;
        bestC = ci;
      }
    }
    primaryChildIdx[i] = bestC;
  }

  const getSegmentNeighbors = (pIdx: number, cIdx: number) => {
    const pNode = graph.nodes[ids[pIdx]];
    let gpIdx = pIdx;
    if (pNode && pNode.parentId) {
      const cand = nodeIndexMap.get(pNode.parentId);
      const gpNode = graph.nodes[pNode.parentId];
      if (cand !== undefined && projVis[cand] && gpNode && gpNode.zone !== 'aorta_root') {
        gpIdx = cand;
      }
    }
    const gcIdx = primaryChildIdx[cIdx] >= 0 ? primaryChildIdx[cIdx] : cIdx;
    return { gpIdx, gcIdx };
  };

  const drawSmoothIodineEdge = (
    gpIdx: number,
    pIdx: number,
    cIdx: number,
    gcIdx: number,
    r0: number,
    r1: number,
    color: string
  ) => {
    const x0 = projX[gpIdx];
    const y0 = projY[gpIdx];
    const x1 = projX[pIdx];
    const y1 = projY[pIdx];
    const x2 = projX[cIdx];
    const y2 = projY[cIdx];
    const x3 = projX[gcIdx];
    const y3 = projY[gcIdx];

    const cp1x = x1 + (x2 - x0) / 6;
    const cp1y = y1 + (y2 - y0) / 6;
    const cp2x = x2 - (x3 - x1) / 6;
    const cp2y = y2 - (y3 - y1) / 6;

    const maxR = Math.max(r0, r1);
    if (maxR > 4.2 && Math.abs(r1 - r0) > 1.0) {
      // Smooth 3-substep tapered tangent capsules along the cubic Bezier curve for giant aneurysms
      const steps = 3;
      ictx.fillStyle = color;
      let prevX = x1;
      let prevY = y1;
      let prevR = r0;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const u = 1 - t;
        const u2 = u * u;
        const t2 = t * t;
        const cx = u2 * u * x1 + 3 * u2 * t * cp1x + 3 * u * t2 * cp2x + t2 * t * x2;
        const cy = u2 * u * y1 + 3 * u2 * t * cp1y + 3 * u * t2 * cp2y + t2 * t * y2;
        const cr = r0 + (r1 - r0) * t;
        const dx = cx - prevX;
        const dy = cy - prevY;
        const dist = Math.hypot(dx, dy);
        if (dist > 0.35) {
          const nx = -dy / dist;
          const ny = dx / dist;
          ictx.beginPath();
          ictx.moveTo(prevX + nx * prevR, prevY + ny * prevR);
          ictx.lineTo(cx + nx * cr, cy + ny * cr);
          ictx.lineTo(cx - nx * cr, cy - ny * cr);
          ictx.lineTo(prevX - nx * prevR, prevY - ny * prevR);
          ictx.closePath();
          ictx.fill();
        }
        ictx.beginPath();
        ictx.arc(prevX, prevY, prevR, 0, Math.PI * 2);
        ictx.arc(cx, cy, cr, 0, Math.PI * 2);
        ictx.fill();
        prevX = cx;
        prevY = cy;
        prevR = cr;
      }
    } else {
      ictx.strokeStyle = color;
      ictx.lineWidth = Math.max(0.95, r0 + r1);
      ictx.beginPath();
      ictx.moveTo(x1, y1);
      if (typeof ictx.bezierCurveTo === 'function') {
        ictx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x2, y2);
      } else {
        ictx.lineTo(x2, y2);
      }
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
    const { gpIdx, gcIdx } = getSegmentNeighbors(pIdx, i);
    drawSmoothIodineEdge(
      gpIdx,
      pIdx,
      i,
      gcIdx,
      Math.max(0.65, projR[pIdx] + 0.72),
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
    const { gpIdx, gcIdx } = getSegmentNeighbors(pIdx, i);
    drawSmoothIodineEdge(
      gpIdx,
      pIdx,
      i,
      gcIdx,
      Math.max(0.48, projR[pIdx] * 0.88),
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

  // 6. ECG-Gated Philips Dynamic Coronary Roadmap (DCR) — Strictly gated on roadmapCaptured!
  //    Never draws a phantom yellow ostial smudge before diagnostic cine captures a real roadmap.
  if (sim.fluoroMode === 'roadmap' && contrast.roadmapCaptured) {
    const rmMap = contrast.roadmapConcentrations;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < n; i++) {
      const node = graph.nodes[ids[i]];
      if (!node || !node.parentId) continue;
      const pIdx = nodeIndexMap.get(node.parentId);
      if (pIdx === undefined || !projVis[i] || !projVis[pIdx]) continue;
      if (node.zone === 'aorta_root') continue;

      const rc = Math.max(rmMap[ids[i]] ?? 0, rmMap[node.parentId] ?? 0);
      if (rc <= 0.04) continue;

      const { gpIdx, gcIdx } = getSegmentNeighbors(pIdx, i);
      const x1 = projX[pIdx];
      const y1 = projY[pIdx];
      const x2 = projX[i];
      const y2 = projY[i];
      const cp1x = x1 + (x2 - projX[gpIdx]) / 6;
      const cp1y = y1 + (y2 - projY[gpIdx]) / 6;
      const cp2x = x2 - (projX[gcIdx] - x1) / 6;
      const cp2y = y2 - (projY[gcIdx] - y1) / 6;

      const diaPx = Math.max(1.8, (projR[i] + projR[pIdx]) * 1.04);
      ctx.strokeStyle = `rgba(217, 155, 38, ${(clamp(rc, 0.15, 1) * 0.22).toFixed(3)})`;
      ctx.lineWidth = diaPx + 1.6;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      if (typeof ctx.bezierCurveTo === 'function') {
        ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x2, y2);
      } else {
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();

      ctx.strokeStyle = `rgba(248, 214, 134, ${(clamp(rc, 0.15, 1) * 0.32).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.2, diaPx * 0.72);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      if (typeof ctx.bezierCurveTo === 'function') {
        ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x2, y2);
      } else {
        ctx.lineTo(x2, y2);
      }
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

/**
 * C2-smooth Catmull-Rom -> cubic Bezier spline stroker (tension = 1/6).
 * Eliminates angular polygonal bends and vertex joint dots across catheters, guidewires & stents.
 */
function strokeSmoothSpline(
  ctx: CanvasRenderingContext2D,
  rawPts: Array<{ x: number; y: number }>
): void {
  if (rawPts.length < 2) return;
  // Filter nearly coincident points so cubic handles stay well-conditioned
  const pts: Array<{ x: number; y: number }> = [rawPts[0]];
  for (let i = 1; i < rawPts.length; i++) {
    const prev = pts[pts.length - 1];
    const cur = rawPts[i];
    const dx = cur.x - prev.x;
    const dy = cur.y - prev.y;
    if (dx * dx + dy * dy >= 0.04 || i === rawPts.length - 1) {
      pts.push(cur);
    }
  }
  const m = pts.length;
  if (m < 2) return;

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  if (m === 2 || typeof ctx.bezierCurveTo !== 'function') {
    for (let i = 1; i < m; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.stroke();
    return;
  }

  for (let i = 0; i < m - 1; i++) {
    const p0 = pts[i > 0 ? i - 1 : 0];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2 < m ? i + 2 : m - 1];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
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
  const { devices, indeflator, deployedStent } = sim.coaxial;

  // 1. 6F Guiding Catheter (EBU 3.5 / JL4 / JR4) — single smooth C2 spline around real aortic arch
  //    Outer dark braided wall + translucent hollow bore + crisp 3.2 mm distal Pt tip marker (zero joint dots!)
  const guide = devices.guide;
  if (guide && guide.inserted && guide.curvePoints.length >= 2) {
    // Extend proximal descending-aorta catheter shaft ~272 mm straight off the bottom detector edge
    // so neither RAO Cranial nor steep Spider Caudal views ever show a floating catheter tail.
    const p0 = guide.curvePoints[0].position;
    const p1 = guide.curvePoints[Math.min(2, guide.curvePoints.length - 1)].position;
    const backDir = normalize3({ x: p0.x - p1.x, y: p0.y - p1.y, z: p0.z - p1.z });
    const descDir = normalize3({ x: backDir.x * 0.14, y: backDir.y * 0.14, z: -1 });
    const extPts: Array<{ x: number; y: number; scale: number }> = [];
    for (let s = 8; s >= 1; s--) {
      const distMm = s * 34;
      const w = Math.min(1, s / 3);
      const dir = normalize3({
        x: backDir.x * (1 - w) + descDir.x * w,
        y: backDir.y * (1 - w) + descDir.y * w,
        z: backDir.z * (1 - w) + descDir.z * w,
      });
      const pr = projectCardiac3DTo2D(
        { x: p0.x + dir.x * distMm, y: p0.y + dir.y * distMm, z: p0.z + dir.z * distMm },
        cam
      );
      if (pr.visible) extPts.push({ x: pr.x, y: pr.y, scale: pr.scalePxPerMm });
    }
    const pts = extPts.concat(projectDeviceCurve(guide, cam));
    if (pts.length >= 2) {
      ctx.save();
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'round';
      const odPx = Math.max(3.0, guide.outerDiameterMm * cam.pxPerMmAtIso * 0.90);
      // Outer dark braided wall
      ctx.strokeStyle = 'rgba(16, 20, 26, 0.78)';
      ctx.lineWidth = odPx;
      strokeSmoothSpline(ctx, pts);
      // Inner translucent hollow catheter bore
      ctx.strokeStyle = 'rgba(148, 156, 166, 0.34)';
      ctx.lineWidth = Math.max(1.0, odPx * 0.44);
      strokeSmoothSpline(ctx, pts);
      // Crisp dark distal platinum tip marker band (3.2 mm)
      const tip = pts[pts.length - 1];
      let prev = pts[pts.length - 2];
      for (let k = pts.length - 2; k >= 0; k--) {
        if (Math.hypot(tip.x - pts[k].x, tip.y - pts[k].y) >= 1.2) {
          prev = pts[k];
          break;
        }
      }
      const dx = tip.x - prev.x;
      const dy = tip.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      const bandPx = clamp(3.2 * tip.scale, 3.2, 7.5);
      ctx.strokeStyle = '#06080c';
      ctx.lineWidth = odPx * 1.04;
      ctx.beginPath();
      ctx.moveTo(tip.x - (dx / len) * bandPx, tip.y - (dy / len) * bandPx);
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
      // Subtle metallic strut cross-hatching (realistic ~0.22 alpha on native fluoro)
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
      strokeSmoothSpline(ctx, up);
      strokeSmoothSpline(ctx, lo);
      ctx.restore();
    }
  }

  // 3. 0.014" Coronary Guidewire — pure monochrome photographic fluoroscopy
  //    Faint steel shaft (0.85 px) + dark Pt-W distal 30 mm spring coil (1.45 px) + smooth curved J-tip (no color circles!)
  const wire = devices.wire;
  if (wire && wire.inserted && wire.curvePoints.length >= 2) {
    const pts = projectDeviceCurve(wire, cam);
    if (pts.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // Faint stainless steel proximal shaft
      ctx.strokeStyle = 'rgba(24, 30, 38, 0.42)';
      ctx.lineWidth = 0.85;
      strokeSmoothSpline(ctx, pts);

      // Dark high-Z platinum-tungsten distal 30 mm spring coil
      const cp = wire.curvePoints;
      const distalPtsRev: Array<{ x: number; y: number }> = [];
      let acc = 0;
      for (let i = cp.length - 1; i >= 0; i--) {
        const p = projectCardiac3DTo2D(cp[i].position, cam);
        if (p.visible) distalPtsRev.push({ x: p.x, y: p.y });
        if (i > 0) {
          acc += Math.hypot(
            cp[i].position.x - cp[i - 1].position.x,
            cp[i].position.y - cp[i - 1].position.y,
            cp[i].position.z - cp[i - 1].position.z
          );
          if (acc >= 30) break;
        }
      }
      if (distalPtsRev.length >= 2) {
        distalPtsRev.reverse();
        ctx.strokeStyle = 'rgba(8, 10, 14, 0.90)';
        ctx.lineWidth = 1.45;
        strokeSmoothSpline(ctx, distalPtsRev);
      }

      // Single-source lumen-clamped elastic J-tip (`wire.jTipPoints`)
      const j2d: Array<{ x: number; y: number }> = [];
      if (wire.jTipPoints && wire.jTipPoints.length >= 2) {
        for (let k = 0; k < wire.jTipPoints.length; k++) {
          const pj = projectCardiac3DTo2D(wire.jTipPoints[k], cam);
          if (pj.visible) j2d.push({ x: pj.x, y: pj.y });
        }
      } else {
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
        ctx.lineWidth = 1.6;
        strokeSmoothSpline(ctx, j2d);
        const end = j2d[j2d.length - 1];
        ctx.fillStyle = '#04060a';
        ctx.beginPath();
        ctx.arc(end.x, end.y, 1.2, 0, Math.PI * 2);
        ctx.fill();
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
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(24, 30, 38, 0.32)';
      ctx.lineWidth = 1.1;
      strokeSmoothSpline(ctx, pts);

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
  let realCtActive = false;
  const glCtx = initGlThorax();
  if (glCtx) {
    const { canvas, gl, program, vao, uniforms, ctTex } = glCtx;
    // Upload real human 3D CT texture once async download + gunzip completes
    realCtActive = maybeUploadRealCtTexture(glCtx);

    // Smart render scale (~0.72x capped at 680px) keeps 96-step 3D CT DRR silky 60 FPS even on SwiftShader!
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

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, ctTex);
    gl.uniform1i(uniforms.uCtVol, 0);
    gl.uniform1f(uniforms.uHasRealCt, realCtActive ? 1.0 : 0.0);
    gl.uniform3f(uniforms.uCtMinMm, glCtx.ctMinMm[0], glCtx.ctMinMm[1], glCtx.ctMinMm[2]);
    gl.uniform3f(uniforms.uCtMaxMm, glCtx.ctMaxMm[0], glCtx.ctMaxMm[1], glCtx.ctMaxMm[2]);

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
    realCtActive,
  };
}
