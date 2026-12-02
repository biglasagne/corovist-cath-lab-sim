import {
  ANATOMY_TEMPLATES,
  buildGraphFromRealTree,
  type RealLibraryTreeKey,
} from '../data/cardiacCases';
import {
  autoGenerateCalloutPins,
  computeContrastBudgetMl,
  computeFujinoScore,
  computeJCtoScore,
  computeQcaLandingMetrics,
  computeSyntaxIScore,
  deriveAccAhaClass,
  estimateBaselinePhysiology,
  formatScctLabel,
  pickOptimalWorkingView,
  SCCT_SEGMENT_CATALOG,
} from '../data/scctSegments';
import type {
  AnatomyTemplateId,
  AnatomicalCalloutPin,
  CardiacCase,
  CaseSourceKind,
  CoronaryDominance,
  CoronaryGraph,
  CoronaryLesionState,
  CoronaryNode,
  CoronaryTerritory,
  CoronaryZone,
  CoroVistCasePackageV1,
  MedinaClass,
  ScctSegmentNumber,
  Vec3,
} from '../types/coronary';

// ============================================================================
// Vasa — 100% Browser-Local Patient Scan Importers, 2D Angiogram QCA
// Unprojector, 60-Second Upcoming Case Builder & Portable Storage
// Zero PHI ever leaves the user's device.
// ============================================================================

export const UPCOMING_CASES_STORAGE_KEY = 'corovist_upcoming_cases_v1';

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function vDist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function vSub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function vCross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

const LV_BASE: Vec3 = { x: 5, y: 2, z: -12 };
const LV_AXIS_RAW: Vec3 = { x: 0.48, y: -0.53, z: -0.7 };
const LV_AXIS_LEN = Math.hypot(LV_AXIS_RAW.x, LV_AXIS_RAW.y, LV_AXIS_RAW.z);
const LV_AXIS: Vec3 = {
  x: LV_AXIS_RAW.x / LV_AXIS_LEN,
  y: LV_AXIS_RAW.y / LV_AXIS_LEN,
  z: LV_AXIS_RAW.z / LV_AXIS_LEN,
};

function computeApexFrac(pos: Vec3, territory: CoronaryTerritory): number {
  if (territory === 'AORTA') return 0;
  const proj =
    (pos.x - LV_BASE.x) * LV_AXIS.x +
    (pos.y - LV_BASE.y) * LV_AXIS.y +
    (pos.z - LV_BASE.z) * LV_AXIS.z;
  return clamp(proj / 80, 0, 1);
}

function finalizeCoronaryGraph(
  nodes: Record<string, CoronaryNode>,
  rootNodeId: string,
  aorticRootNodeId: string,
  targetOstiumNodeId: string,
  targetSystem: 'LCA' | 'RCA',
  targetTerritory: CoronaryTerritory,
  dominance: CoronaryDominance = 'right'
): CoronaryGraph {
  for (const id of Object.keys(nodes)) {
    nodes[id].childrenIds = [];
  }
  for (const id of Object.keys(nodes)) {
    const pid = nodes[id].parentId;
    if (pid && nodes[pid]) {
      nodes[pid].childrenIds.push(id);
    }
  }

  const orderedNodeIds: string[] = [];
  const queue: string[] = [rootNodeId];
  let head = 0;
  const visited = new Set<string>([rootNodeId]);
  while (head < queue.length) {
    const id = queue[head++];
    orderedNodeIds.push(id);
    const ch = nodes[id].childrenIds;
    for (let i = 0; i < ch.length; i++) {
      if (!visited.has(ch[i])) {
        visited.add(ch[i]);
        queue.push(ch[i]);
      }
    }
  }

  nodes[rootNodeId].arcLengthFromRoot = 0;
  for (let i = 0; i < orderedNodeIds.length; i++) {
    const node = nodes[orderedNodeIds[i]];
    const parent = node.parentId ? nodes[node.parentId] : null;
    if (parent) {
      node.arcLengthFromRoot = parent.arcLengthFromRoot + vDist(parent.position, node.position);
    }
    const child = node.childrenIds.length > 0 ? nodes[node.childrenIds[0]] : null;
    if (parent && child) {
      const v1 = vSub(node.position, parent.position);
      const v2 = vSub(child.position, node.position);
      const v3 = vSub(child.position, parent.position);
      const cr = vCross(v1, v2);
      const denom =
        Math.hypot(v1.x, v1.y, v1.z) *
        Math.hypot(v2.x, v2.y, v2.z) *
        Math.hypot(v3.x, v3.y, v3.z);
      node.curvature = denom > 1e-6 ? clamp((2 * Math.hypot(cr.x, cr.y, cr.z)) / denom, 0, 0.45) : 0;
    } else {
      node.curvature = 0;
    }
  }

  return {
    rootNodeId,
    targetOstiumNodeId,
    aorticRootNodeId,
    targetSystem,
    nodes,
    orderedNodeIds,
    targetTerritory,
    dominance,
  };
}

function addSyntheticAortaBridge(
  nodes: Record<string, CoronaryNode>,
  targetOstPos: Vec3
): { rootNodeId: string; aorticRootNodeId: string; sinusExitId: string } {
  const aoPts: Array<{ id: string; pos: Vec3; r: number; name: string }> = [
    { id: 'ao_0', pos: { x: 5.5, y: 2.0, z: 62.0 }, r: 14.5, name: 'Ascending Aorta' },
    { id: 'ao_1', pos: { x: 4.5, y: 1.0, z: 50.0 }, r: 14.8, name: 'Ascending Aorta' },
    { id: 'ao_2', pos: { x: 3.2, y: 0.2, z: 38.0 }, r: 15.0, name: 'Ascending Aorta' },
    { id: 'ao_3', pos: { x: 1.6, y: 0.0, z: 26.0 }, r: 15.4, name: 'Sinotubular Junction' },
    { id: 'ao_4', pos: { x: 0.0, y: 0.0, z: 14.0 }, r: 16.0, name: 'Sinus of Valsalva' },
  ];
  let prev: string | null = null;
  for (const pt of aoPts) {
    nodes[pt.id] = {
      id: pt.id,
      position: pt.pos,
      radius: pt.r,
      parentId: prev,
      childrenIds: [],
      territory: 'AORTA',
      zone: 'aorta_root',
      segmentName: pt.name,
      arcLengthFromRoot: 0,
      curvature: 0,
      isTargetTerritory: false,
      contractility: 0.25,
      apexFrac: 0,
      scctAbbr: 'Ao',
    };
    prev = pt.id;
  }

  let sinusPrev = 'ao_4';
  for (let k = 1; k <= 3; k++) {
    const t = k / 4;
    const id = `sinus_${k - 1}`;
    nodes[id] = {
      id,
      position: {
        x: targetOstPos.x * t,
        y: targetOstPos.y * t,
        z: 14.0 + (targetOstPos.z - 14.0) * t,
      },
      radius: 12.0 * (1 - t) + 2.6 * t,
      parentId: sinusPrev,
      childrenIds: [],
      territory: 'AORTA',
      zone: 'aorta_root',
      segmentName: 'Coronary Sinus',
      arcLengthFromRoot: 0,
      curvature: 0,
      isTargetTerritory: false,
      contractility: 0.4,
      apexFrac: 0,
      scctAbbr: 'Sinus',
    };
    sinusPrev = id;
  }

  return { rootNodeId: 'ao_0', aorticRootNodeId: 'ao_2', sinusExitId: sinusPrev };
}

function resamplePointsWithRadius(
  pts: Vec3[],
  radii: number[],
  stepMm = 2.2
): Array<{ pos: Vec3; r: number }> {
  if (pts.length <= 1) {
    return pts.map((pos, i) => ({ pos: { ...pos }, r: radii[i] ?? 1.4 }));
  }
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + vDist(pts[i - 1], pts[i]));
  }
  const total = cum[cum.length - 1];
  if (total < 0.5) return [{ pos: { ...pts[0] }, r: radii[0] ?? 1.4 }];

  const steps = Math.max(2, Math.round(total / stepMm));
  const out: Array<{ pos: Vec3; r: number }> = [];
  let cur = 0;
  for (let k = 0; k <= steps; k++) {
    const target = (k / steps) * total;
    while (cur < cum.length - 2 && cum[cur + 1] < target) cur++;
    const seg = Math.max(1e-6, cum[cur + 1] - cum[cur]);
    const t = clamp((target - cum[cur]) / seg, 0, 1);
    const a = pts[cur];
    const b = pts[cur + 1];
    out.push({
      pos: {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: a.z + (b.z - a.z) * t,
      },
      r: (radii[cur] ?? 1.4) + ((radii[cur + 1] ?? 1.4) - (radii[cur] ?? 1.4)) * t,
    });
  }
  return out;
}

// ============================================================================
// A1. 3D Mesh / Centerline Parsers (.vtp, .vtk, .stl, .obj)
// ============================================================================
export interface ParsedCenterlineData {
  points: Vec3[];
  polylines: number[][];
  radiiMm: number[];
  detectedUnit: 'mm' | 'cm';
  detectedOrientation: 'lps' | 'ras';
  sourceFormat: 'VTP' | 'VTK' | 'STL' | 'OBJ';
  vertexCount: number;
}

function parseNumberList(raw: string): number[] {
  const tokens = raw.trim().split(/\s+/);
  const out: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!tokens[i]) continue;
    const n = Number(tokens[i]);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

function detectUnitsAndOrientation(points: Vec3[]): {
  detectedUnit: 'mm' | 'cm';
  detectedOrientation: 'lps' | 'ras';
} {
  if (points.length === 0) return { detectedUnit: 'mm', detectedOrientation: 'lps' };
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const maxSpan = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  // SimVascular VMR models live in cm (span ~8..25), whereas DICOM/ASOCA/ImageCAS live in mm (~60..190)
  const detectedUnit: 'mm' | 'cm' = maxSpan > 0 && maxSpan < 30 ? 'cm' : 'mm';
  // Heuristic: if mean X is strongly negative while span is cm (SimVascular RAS), suggest RAS
  const detectedOrientation: 'lps' | 'ras' = detectedUnit === 'cm' ? 'ras' : 'lps';
  return { detectedUnit, detectedOrientation };
}

/** Extract a clean centerline + inscribed radius polyline from a 3D surface triangle cloud (STL/OBJ) */
function extractCenterlineFromSurfaceCloud(vertices: Vec3[]): {
  points: Vec3[];
  polylines: number[][];
  radiiMm: number[];
} {
  if (vertices.length === 0) {
    return { points: [], polylines: [], radiiMm: [] };
  }
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const v of vertices) {
    if (v.z < minZ) minZ = v.z;
    if (v.z > maxZ) maxZ = v.z;
  }
  const spanZ = Math.max(1e-3, maxZ - minZ);
  const numBins = clamp(Math.round(vertices.length > 40 ? 28 : vertices.length), 8, 42);

  // Bin descending from superior (maxZ = ostium) to inferior (minZ = apex)
  const bins: Vec3[][] = Array.from({ length: numBins }, () => []);
  for (const v of vertices) {
    const idx = clamp(Math.floor(((maxZ - v.z) / spanZ) * (numBins - 1)), 0, numBins - 1);
    bins[idx].push(v);
  }

  const points: Vec3[] = [];
  const radiiMm: number[] = [];
  for (const bucket of bins) {
    if (bucket.length === 0) continue;
    let cx = 0,
      cy = 0,
      cz = 0;
    for (const p of bucket) {
      cx += p.x;
      cy += p.y;
      cz += p.z;
    }
    cx /= bucket.length;
    cy /= bucket.length;
    cz /= bucket.length;

    let rSum = 0;
    for (const p of bucket) {
      rSum += Math.hypot(p.x - cx, p.y - cy);
    }
    const rEst = clamp(rSum / bucket.length, 0.7, 3.5);
    points.push({ x: cx, y: cy, z: cz });
    radiiMm.push(rEst);
  }

  const polyline = points.map((_, idx) => idx);
  return { points, polylines: polyline.length >= 2 ? [polyline] : [], radiiMm };
}

/** Parses VTK XML PolyData (.vtp) — works in both Browser and Node (regex fallback if DOMParser absent) */
export function parseVtpPolyData(xmlText: string): ParsedCenterlineData {
  // Helper extracting <DataArray ...>content</DataArray> blocks inside a parent section
  const extractSection = (tag: string): string => {
    const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const m = xmlText.match(re);
    return m ? m[1] : '';
  };

  const extractDataArrays = (sectionXml: string): Array<{ name: string; text: string }> => {
    const out: Array<{ name: string; text: string }> = [];
    const re = /<DataArray([^>]*)>([\s\S]*?)<\/DataArray>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(sectionXml)) !== null) {
      const attrs = m[1];
      const nameMatch = attrs.match(/Name\s*=\s*["']([^"']+)["']/i);
      out.push({ name: nameMatch ? nameMatch[1] : '', text: m[2] });
    }
    return out;
  };

  const ptsSection = extractSection('Points');
  const ptsArrays = extractDataArrays(ptsSection);
  const ptsNums = ptsArrays.length > 0 ? parseNumberList(ptsArrays[0].text) : [];
  const points: Vec3[] = [];
  for (let i = 0; i + 2 < ptsNums.length; i += 3) {
    points.push({ x: ptsNums[i], y: ptsNums[i + 1], z: ptsNums[i + 2] });
  }

  // Radii from PointData (MaximumInscribedSphereRadius / Radius / radius)
  const pdSection = extractSection('PointData');
  const pdArrays = extractDataArrays(pdSection);
  const radArr = pdArrays.find((a) => /radius|misr/i.test(a.name));
  const rawRadii = radArr ? parseNumberList(radArr.text) : [];
  const radiiMm = points.map((_, idx) =>
    rawRadii[idx] && rawRadii[idx] > 0 ? rawRadii[idx] : 1.45
  );

  // Polylines from <Lines>
  const linesSection = extractSection('Lines');
  const linesArrays = extractDataArrays(linesSection);
  const connArr = linesArrays.find((a) => /connectivity/i.test(a.name));
  const offArr = linesArrays.find((a) => /offsets/i.test(a.name));
  const polylines: number[][] = [];
  if (connArr && offArr) {
    const conn = parseNumberList(connArr.text);
    const offs = parseNumberList(offArr.text);
    let prev = 0;
    for (let i = 0; i < offs.length; i++) {
      const end = Math.min(conn.length, offs[i]);
      const line: number[] = [];
      for (let k = prev; k < end; k++) {
        if (conn[k] >= 0 && conn[k] < points.length) line.push(conn[k]);
      }
      if (line.length >= 2) polylines.push(line);
      prev = end;
    }
  }

  // If .vtp contains surface Polys rather than Lines, derive slice centerline automatically
  let finalPoints = points;
  let finalPolylines = polylines;
  let finalRadii = radiiMm;
  if (finalPolylines.length === 0 && points.length >= 2) {
    if (xmlText.includes('<Polys>') && points.length > 80) {
      const extracted = extractCenterlineFromSurfaceCloud(points);
      finalPoints = extracted.points;
      finalPolylines = extracted.polylines;
      finalRadii = extracted.radiiMm;
    } else {
      finalPolylines = [points.map((_, idx) => idx)];
    }
  }

  const { detectedUnit, detectedOrientation } = detectUnitsAndOrientation(finalPoints);
  return {
    points: finalPoints,
    polylines: finalPolylines,
    radiiMm: finalRadii,
    detectedUnit,
    detectedOrientation,
    sourceFormat: 'VTP',
    vertexCount: points.length,
  };
}

/** Parses ASCII legacy VTK PolyData (.vtk) centerlines or surfaces */
export function parseLegacyVtk(text: string): ParsedCenterlineData {
  const lines = text.split(/\r?\n/);
  const points: Vec3[] = [];
  const polylines: number[][] = [];
  const rawRadii: number[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (line.startsWith('POINTS ')) {
      const nPts = parseInt(line.split(/\s+/)[1], 10) || 0;
      const nums: number[] = [];
      i++;
      while (i < lines.length && nums.length < nPts * 3) {
        const cur = lines[i].trim();
        if (/^[A-Za-z]/.test(cur)) break;
        nums.push(...parseNumberList(cur));
        i++;
      }
      for (let k = 0; k + 2 < nums.length && points.length < nPts; k += 3) {
        points.push({ x: nums[k], y: nums[k + 1], z: nums[k + 2] });
      }
      continue;
    }

    if (line.startsWith('LINES ')) {
      const parts = line.split(/\s+/);
      const nLines = parseInt(parts[1], 10) || 0;
      i++;
      let read = 0;
      while (i < lines.length && read < nLines) {
        const cur = lines[i].trim();
        if (!cur) {
          i++;
          continue;
        }
        if (/^[A-Za-z]/.test(cur)) break;
        const vals = parseNumberList(cur);
        if (vals.length >= 3) {
          const cnt = vals[0];
          const poly = vals.slice(1, 1 + cnt).filter((idx) => idx >= 0 && idx < points.length);
          if (poly.length >= 2) polylines.push(poly);
        }
        read++;
        i++;
      }
      continue;
    }

    if (/SCALARS\s+\S*(radius|misr)\S*/i.test(line)) {
      i++;
      if (i < lines.length && lines[i].trim().startsWith('LOOKUP_TABLE')) i++;
      while (i < lines.length && rawRadii.length < points.length) {
        const cur = lines[i].trim();
        if (!cur) {
          i++;
          continue;
        }
        if (/^[A-Za-z]/.test(cur)) break;
        rawRadii.push(...parseNumberList(cur));
        i++;
      }
      continue;
    }

    i++;
  }

  let finalPoints = points;
  let finalPolylines = polylines;
  let finalRadii = points.map((_, idx) =>
    rawRadii[idx] && rawRadii[idx] > 0 ? rawRadii[idx] : 1.45
  );

  if (finalPolylines.length === 0 && points.length >= 2) {
    if (points.length > 100) {
      const extracted = extractCenterlineFromSurfaceCloud(points);
      finalPoints = extracted.points;
      finalPolylines = extracted.polylines;
      finalRadii = extracted.radiiMm;
    } else {
      finalPolylines = [points.map((_, idx) => idx)];
    }
  }

  const { detectedUnit, detectedOrientation } = detectUnitsAndOrientation(finalPoints);
  return {
    points: finalPoints,
    polylines: finalPolylines,
    radiiMm: finalRadii,
    detectedUnit,
    detectedOrientation,
    sourceFormat: 'VTK',
    vertexCount: points.length,
  };
}

/** Parses Binary or ASCII STL mesh buffer and extracts a clean centerline skeleton */
export function parseStlBuffer(buf: ArrayBuffer): ParsedCenterlineData {
  const bytes = new Uint8Array(buf);
  const vertices: Vec3[] = [];
  const headerText = new TextDecoder('ascii').decode(bytes.subarray(0, Math.min(256, bytes.length)));
  const looksAscii = headerText.trimStart().startsWith('solid') && headerText.includes('facet');

  if (looksAscii) {
    const fullText = new TextDecoder('utf-8').decode(bytes);
    const re = /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(fullText)) !== null) {
      vertices.push({ x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) });
    }
  } else if (bytes.byteLength >= 84) {
    const dv = new DataView(buf);
    const triCount = dv.getUint32(80, true);
    const maxTris = Math.min(triCount, Math.floor((bytes.byteLength - 84) / 50));
    let off = 84;
    for (let t = 0; t < maxTris; t++) {
      // Skip 12-byte normal; read 3 vertices (36 bytes) + 2-byte attr
      for (let v = 0; v < 3; v++) {
        const vx = dv.getFloat32(off + 12 + v * 12, true);
        const vy = dv.getFloat32(off + 12 + v * 12 + 4, true);
        const vz = dv.getFloat32(off + 12 + v * 12 + 8, true);
        if (Number.isFinite(vx) && Number.isFinite(vy) && Number.isFinite(vz)) {
          vertices.push({ x: vx, y: vy, z: vz });
        }
      }
      off += 50;
    }
  }

  const extracted = extractCenterlineFromSurfaceCloud(vertices);
  const { detectedUnit, detectedOrientation } = detectUnitsAndOrientation(extracted.points);
  return {
    points: extracted.points,
    polylines: extracted.polylines,
    radiiMm: extracted.radiiMm,
    detectedUnit,
    detectedOrientation,
    sourceFormat: 'STL',
    vertexCount: vertices.length,
  };
}

/** Parses Wavefront .obj mesh/polyline text */
export function parseObjText(text: string): ParsedCenterlineData {
  const vertices: Vec3[] = [];
  const polylines: number[][] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('v ')) {
      const parts = line.split(/\s+/);
      if (parts.length >= 4) {
        const x = Number(parts[1]);
        const y = Number(parts[2]);
        const z = Number(parts[3]);
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
          vertices.push({ x, y, z });
        }
      }
    } else if (line.startsWith('l ')) {
      const idxs = line
        .slice(2)
        .trim()
        .split(/\s+/)
        .map((tok) => parseInt(tok.split('/')[0], 10) - 1)
        .filter((idx) => idx >= 0 && idx < vertices.length);
      if (idxs.length >= 2) polylines.push(idxs);
    }
  }

  if (polylines.length > 0) {
    const radiiMm = vertices.map(() => 1.45);
    const { detectedUnit, detectedOrientation } = detectUnitsAndOrientation(vertices);
    return {
      points: vertices,
      polylines,
      radiiMm,
      detectedUnit,
      detectedOrientation,
      sourceFormat: 'OBJ',
      vertexCount: vertices.length,
    };
  }

  const extracted = extractCenterlineFromSurfaceCloud(vertices);
  const { detectedUnit, detectedOrientation } = detectUnitsAndOrientation(extracted.points);
  return {
    points: extracted.points,
    polylines: extracted.polylines,
    radiiMm: extracted.radiiMm,
    detectedUnit,
    detectedOrientation,
    sourceFormat: 'OBJ',
    vertexCount: vertices.length,
  };
}

/** Converts parsed 3D centerline polylines into a fully valid, beating DICOM-LPS CoronaryGraph */
export function buildCoronaryGraphFromCenterlinePoints(
  parsed: ParsedCenterlineData,
  options: {
    targetSystem?: 'LCA' | 'RCA';
    unitOverride?: 'auto' | 'mm' | 'cm';
    orientationOverride?: 'auto' | 'lps' | 'ras';
    dominance?: CoronaryDominance;
  } = {}
): CoronaryGraph {
  const targetSystem = options.targetSystem ?? 'LCA';
  const unit = options.unitOverride && options.unitOverride !== 'auto' ? options.unitOverride : parsed.detectedUnit;
  const orient =
    options.orientationOverride && options.orientationOverride !== 'auto'
      ? options.orientationOverride
      : parsed.detectedOrientation;

  const scale = unit === 'cm' ? 10.0 : 1.0;
  const flipXY = orient === 'ras' ? -1.0 : 1.0;

  // Transform all points into DICOM LPS mm
  const ptsLps: Vec3[] = parsed.points.map((p) => ({
    x: p.x * scale * flipXY,
    y: p.y * scale * flipXY,
    z: p.z * scale,
  }));
  const radLps: number[] = parsed.radiiMm.map((r) => clamp(r * scale, 0.55, 6.5));

  if (ptsLps.length < 2) {
    return buildGraphFromRealTree('icx_3', targetSystem);
  }

  // Build undirected adjacency across polylines and pick the most superior point as coronary ostium root
  const adj = new Map<number, Set<number>>();
  const ensure = (idx: number) => {
    if (!adj.has(idx)) adj.set(idx, new Set());
    return adj.get(idx)!;
  };
  for (const poly of parsed.polylines) {
    for (let i = 0; i < poly.length - 1; i++) {
      const u = poly[i];
      const v = poly[i + 1];
      if (u !== v) {
        ensure(u).add(v);
        ensure(v).add(u);
      }
    }
  }
  if (adj.size === 0) {
    for (let i = 0; i < ptsLps.length - 1; i++) {
      ensure(i).add(i + 1);
      ensure(i + 1).add(i);
    }
  }

  // Pick highest-Z endpoint (degree 1) as ostium; fallback to global max-Z point
  let ostIdx = 0;
  let bestZ = -Infinity;
  for (const [idx, nbrs] of adj.entries()) {
    const bonus = nbrs.size <= 1 ? 8 : 0;
    if (ptsLps[idx].z + bonus > bestZ) {
      bestZ = ptsLps[idx].z + bonus;
      ostIdx = idx;
    }
  }

  // Center ostium at canonical physiological location: LMCA (+14, +6, +14) or RCA (-12, -13, +15)
  const targetOstPos: Vec3 =
    targetSystem === 'RCA' ? { x: -12, y: -13, z: 15 } : { x: 14, y: 6, z: 14 };
  const shift: Vec3 = {
    x: ptsLps[ostIdx].x - targetOstPos.x,
    y: ptsLps[ostIdx].y - targetOstPos.y,
    z: ptsLps[ostIdx].z - targetOstPos.z,
  };
  const centeredPts = ptsLps.map((p) => ({
    x: p.x - shift.x,
    y: p.y - shift.y,
    z: p.z - shift.z,
  }));

  // BFS spanning tree from ostIdx; snap disconnected sub-components cleanly onto nearest visited node
  const parentMap = new Map<number, number | null>();
  const visited = new Set<number>();
  const runBfs = (start: number, attachTo: number | null) => {
    const q: number[] = [start];
    visited.add(start);
    parentMap.set(start, attachTo);
    while (q.length > 0) {
      const u = q.shift()!;
      for (const v of adj.get(u) ?? []) {
        if (!visited.has(v)) {
          visited.add(v);
          parentMap.set(v, u);
          q.push(v);
        }
      }
    }
  };
  runBfs(ostIdx, null);

  for (let pass = 0; pass < 12 && visited.size < adj.size; pass++) {
    let bestU = -1;
    let bestV = -1;
    let bestD = Infinity;
    for (const u of adj.keys()) {
      if (visited.has(u)) continue;
      for (const v of visited) {
        const d = vDist(centeredPts[u], centeredPts[v]);
        if (d < bestD) {
          bestD = d;
          bestU = u;
          bestV = v;
        }
      }
    }
    if (bestU < 0) break;
    runBfs(bestU, bestV);
  }

  // Build CoronaryNode dictionary with synthetic aortic root & sinus bridge
  const nodes: Record<string, CoronaryNode> = {};
  const { rootNodeId, aorticRootNodeId, sinusExitId } = addSyntheticAortaBridge(nodes, targetOstPos);

  const territory: CoronaryTerritory = targetSystem === 'RCA' ? 'RCA' : 'LAD';
  const ostNodeId = targetSystem === 'RCA' ? 'rca_0' : 'lmca_0';

  // Compute hop depth from ostium to assign SCCT prox/mid/dist
  const childrenMap = new Map<number, number[]>();
  for (const [u, p] of parentMap.entries()) {
    if (p !== null) {
      const list = childrenMap.get(p) ?? [];
      list.push(u);
      childrenMap.set(p, list);
    }
  }

  // Walk maximal chains & resample uniformly to ~2.3 mm
  const rawToNid = new Map<number, string>();
  nodes[ostNodeId] = {
    id: ostNodeId,
    position: { ...centeredPts[ostIdx] },
    radius: Math.max(1.5, radLps[ostIdx]),
    parentId: sinusExitId,
    childrenIds: [],
    territory: targetSystem === 'RCA' ? 'RCA' : 'LMCA',
    zone: 'ostium',
    segmentName: targetSystem === 'RCA' ? 'RCA Ostium' : 'LMCA Ostium',
    arcLengthFromRoot: 0,
    curvature: 0,
    isTargetTerritory: true,
    contractility: 0.75,
    apexFrac: computeApexFrac(centeredPts[ostIdx], territory),
    scctSegment: targetSystem === 'RCA' ? 1 : 5,
    scctAbbr: targetSystem === 'RCA' ? 'pRCA' : 'LM',
  };
  rawToNid.set(ostIdx, ostNodeId);

  let branchSeq = 0;
  let mainPrefixCount = 1;
  const walkQueue: Array<{ startRaw: number; firstChild: number; isMain: boolean }> = [];
  const rootChildren = childrenMap.get(ostIdx) ?? [];
  rootChildren.forEach((ch, idx) =>
    walkQueue.push({ startRaw: ostIdx, firstChild: ch, isMain: idx === 0 })
  );

  while (walkQueue.length > 0) {
    const { startRaw, firstChild, isMain } = walkQueue.shift()!;
    const rawChain = [startRaw, firstChild];
    let curr = firstChild;
    while ((childrenMap.get(curr)?.length ?? 0) === 1) {
      const nxt = childrenMap.get(curr)![0];
      rawChain.push(nxt);
      curr = nxt;
    }

    const resampled = resamplePointsWithRadius(
      rawChain.map((idx) => centeredPts[idx]),
      rawChain.map((idx) => radLps[idx]),
      2.4
    );

    let prevId = rawToNid.get(startRaw) ?? ostNodeId;
    const prefix = isMain ? (targetSystem === 'RCA' ? 'rca' : 'lad') : `br${branchSeq++}`;

    for (let k = 1; k < resampled.length; k++) {
      const frac = k / Math.max(1, resampled.length - 1);
      const nid = isMain ? `${prefix}_${mainPrefixCount++}` : `${prefix}_${k}`;
      let zone: CoronaryZone;
      let scct: ScctSegmentNumber;
      if (targetSystem === 'RCA') {
        zone = isMain ? (frac < 0.35 ? 'rca_prox' : frac < 0.7 ? 'rca_mid' : 'rca_dist') : 'pda_plv';
        scct = isMain ? (frac < 0.35 ? 1 : frac < 0.7 ? 2 : 3) : 4;
      } else {
        zone = isMain ? (frac < 0.32 ? 'lad_prox' : frac < 0.68 ? 'lad_mid' : 'lad_dist') : 'diagonal';
        scct = isMain ? (frac < 0.32 ? 6 : frac < 0.68 ? 7 : 8) : 9;
      }
      const meta = SCCT_SEGMENT_CATALOG[scct];
      nodes[nid] = {
        id: nid,
        position: resampled[k].pos,
        radius: clamp(resampled[k].r, 0.7, 5.5),
        parentId: prevId,
        childrenIds: [],
        territory,
        zone,
        segmentName: meta.name,
        arcLengthFromRoot: 0,
        curvature: 0,
        isTargetTerritory: isMain,
        contractility: 1.0,
        apexFrac: computeApexFrac(resampled[k].pos, territory),
        scctSegment: scct,
        scctAbbr: meta.abbr,
      };
      prevId = nid;
    }
    rawToNid.set(curr, prevId);

    const nextChildren = childrenMap.get(curr) ?? [];
    nextChildren.forEach((ch, idx) =>
      walkQueue.push({ startRaw: curr, firstChild: ch, isMain: isMain && idx === 0 })
    );
  }

  return finalizeCoronaryGraph(
    nodes,
    rootNodeId,
    aorticRootNodeId,
    ostNodeId,
    targetSystem,
    territory,
    options.dominance ?? 'right'
  );
}

// ============================================================================
// A2. Cardiac CTA Volume Parsers (.nii / .nii.gz & multi-file .dcm) + 3-Plane MPR
// ============================================================================
export interface CardiacCtaVolume {
  dims: [number, number, number];
  spacingMm: [number, number, number];
  originMm: [number, number, number];
  data: Int16Array;
  format: 'NIFTI' | 'DICOM';
  patientLabel: string;
}

async function gunzipBuffer(buf: ArrayBuffer): Promise<ArrayBuffer> {
  if (typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('gzip');
    const stream = new Response(buf).body!.pipeThrough(ds);
    return new Response(stream).arrayBuffer();
  }
  throw new Error('Gzip DecompressionStream is not available in this runtime.');
}

/** Browser-native NIfTI-1 parser supporting uncompressed .nii and gzipped .nii.gz */
export async function parseNiftiBuffer(
  arrayBuffer: ArrayBuffer,
  fileName = 'cardiac_cta.nii.gz'
): Promise<CardiacCtaVolume> {
  const headBytes = new Uint8Array(arrayBuffer, 0, Math.min(2, arrayBuffer.byteLength));
  const isGzip = headBytes.length >= 2 && headBytes[0] === 0x1f && headBytes[1] === 0x8b;
  const rawBuf = isGzip ? await gunzipBuffer(arrayBuffer) : arrayBuffer;

  if (rawBuf.byteLength < 352) {
    throw new Error('Invalid NIfTI-1 file: header shorter than 352 bytes.');
  }

  const dv = new DataView(rawBuf);
  const sizeofHdrLE = dv.getInt32(0, true);
  const littleEndian = sizeofHdrLE === 348;
  const nx = Math.max(1, dv.getInt16(42, littleEndian));
  const ny = Math.max(1, dv.getInt16(44, littleEndian));
  const nz = Math.max(1, dv.getInt16(46, littleEndian));
  const datatype = dv.getInt16(70, littleEndian);
  const sx = Math.abs(dv.getFloat32(80, littleEndian)) || 1.0;
  const sy = Math.abs(dv.getFloat32(84, littleEndian)) || 1.0;
  const sz = Math.abs(dv.getFloat32(88, littleEndian)) || 1.0;
  const voxOffset = Math.max(348, Math.round(dv.getFloat32(108, littleEndian) || 352));
  const sclSlopeRaw = dv.getFloat32(112, littleEndian);
  const sclSlope = Number.isFinite(sclSlopeRaw) && sclSlopeRaw !== 0 ? sclSlopeRaw : 1.0;
  const sclInter = dv.getFloat32(116, littleEndian) || 0.0;

  const sformCode = dv.getInt16(254, littleEndian);
  const ox = sformCode > 0 ? dv.getFloat32(292, littleEndian) : -(nx * sx) * 0.5;
  const oy = sformCode > 0 ? dv.getFloat32(308, littleEndian) : -(ny * sy) * 0.5;
  const oz = sformCode > 0 ? dv.getFloat32(324, littleEndian) : -(nz * sz) * 0.5;

  const totalVox = nx * ny * nz;
  const data = new Int16Array(totalVox);
  const byteLen = rawBuf.byteLength;

  for (let i = 0; i < totalVox; i++) {
    let rawVal = 0;
    if (datatype === 2) {
      // uint8
      const p = voxOffset + i;
      rawVal = p < byteLen ? dv.getUint8(p) : 0;
    } else if (datatype === 4) {
      // int16
      const p = voxOffset + i * 2;
      rawVal = p + 1 < byteLen ? dv.getInt16(p, littleEndian) : 0;
    } else if (datatype === 512) {
      // uint16
      const p = voxOffset + i * 2;
      rawVal = p + 1 < byteLen ? dv.getUint16(p, littleEndian) : 0;
    } else if (datatype === 16) {
      // float32
      const p = voxOffset + i * 4;
      rawVal = p + 3 < byteLen ? dv.getFloat32(p, littleEndian) : 0;
    } else {
      const p = voxOffset + i * 2;
      rawVal = p + 1 < byteLen ? dv.getInt16(p, littleEndian) : 0;
    }
    data[i] = Math.round(clamp(rawVal * sclSlope + sclInter, -2048, 4096));
  }

  return {
    dims: [nx, ny, nz],
    spacingMm: [sx, sy, sz],
    originMm: [ox, oy, oz],
    data,
    format: 'NIFTI',
    patientLabel: fileName.replace(/\.(nii\.gz|nii)$/i, ''),
  };
}

interface ParsedDicomSlice {
  rows: number;
  cols: number;
  pixelSpacing: [number, number];
  sliceThickness: number;
  ipp: [number, number, number];
  sliceLocation: number;
  slope: number;
  intercept: number;
  bitsAllocated: number;
  pixelRepresentation: number;
  patientName: string;
  pixels: Int16Array;
}

const LONG_VRS = new Set(['OB', 'OW', 'OF', 'SQ', 'UT', 'UN', 'UC', 'UR', 'OD', 'OL']);

function parseSingleDicomBuffer(buf: ArrayBuffer): ParsedDicomSlice {
  const bytes = new Uint8Array(buf);
  const dv = new DataView(buf);
  const decoder = new TextDecoder('latin1');

  let pos = 0;
  if (bytes.byteLength > 132 && decoder.decode(bytes.subarray(128, 132)) === 'DICM') {
    pos = 132;
  }

  let rows = 64;
  let cols = 64;
  let bitsAllocated = 16;
  let pixelRepresentation = 0;
  let slope = 1.0;
  let intercept = 0.0;
  let sliceThickness = 2.0;
  let sliceLocation = 0.0;
  let pixelSpacing: [number, number] = [1.0, 1.0];
  let ipp: [number, number, number] = [0, 0, 0];
  let patientName = 'Local DICOM';
  let pixelOffset = -1;
  let pixelLen = 0;

  while (pos + 8 <= bytes.byteLength) {
    const group = dv.getUint16(pos, true);
    const elem = dv.getUint16(pos + 2, true);
    pos += 4;

    // Detect Explicit vs Implicit VR
    const c0 = bytes[pos];
    const c1 = bytes[pos + 1];
    const isUpper = c0 >= 65 && c0 <= 90 && c1 >= 65 && c1 <= 90;
    let vr = '';
    let len = 0;

    if (isUpper) {
      vr = String.fromCharCode(c0, c1);
      if (LONG_VRS.has(vr)) {
        pos += 4;
        len = dv.getUint32(pos, true);
        pos += 4;
      } else {
        len = dv.getUint16(pos + 2, true);
        pos += 4;
      }
    } else {
      len = dv.getUint32(pos, true);
      pos += 4;
    }

    if (len === 0xffffffff) break;
    if (group === 0x7fe0 && elem === 0x0010) {
      pixelOffset = pos;
      pixelLen = Math.min(len, bytes.byteLength - pos);
      break;
    }

    const valEnd = Math.min(bytes.byteLength, pos + len);
    if (group === 0x0028 && elem === 0x0010 && len >= 2) rows = dv.getUint16(pos, true);
    else if (group === 0x0028 && elem === 0x0011 && len >= 2) cols = dv.getUint16(pos, true);
    else if (group === 0x0028 && elem === 0x0100 && len >= 2) bitsAllocated = dv.getUint16(pos, true);
    else if (group === 0x0028 && elem === 0x0103 && len >= 2) pixelRepresentation = dv.getUint16(pos, true);
    else if (group === 0x0028 && elem === 0x0030) {
      const parts = decoder.decode(bytes.subarray(pos, valEnd)).trim().split('\\');
      if (parts.length >= 2) {
        pixelSpacing = [Number(parts[0]) || 1.0, Number(parts[1]) || 1.0];
      }
    } else if (group === 0x0018 && elem === 0x0050) {
      sliceThickness = Number(decoder.decode(bytes.subarray(pos, valEnd)).trim()) || 2.0;
    } else if (group === 0x0020 && elem === 0x1041) {
      sliceLocation = Number(decoder.decode(bytes.subarray(pos, valEnd)).trim()) || 0;
    } else if (group === 0x0020 && elem === 0x0032) {
      const parts = decoder.decode(bytes.subarray(pos, valEnd)).trim().split('\\');
      if (parts.length >= 3) {
        ipp = [Number(parts[0]) || 0, Number(parts[1]) || 0, Number(parts[2]) || 0];
        sliceLocation = ipp[2];
      }
    } else if (group === 0x0028 && elem === 0x1052) {
      intercept = Number(decoder.decode(bytes.subarray(pos, valEnd)).trim()) || 0;
    } else if (group === 0x0028 && elem === 0x1053) {
      slope = Number(decoder.decode(bytes.subarray(pos, valEnd)).trim()) || 1;
    } else if (group === 0x0010 && elem === 0x0010) {
      patientName = decoder.decode(bytes.subarray(pos, valEnd)).trim() || 'Local DICOM';
    }

    pos = valEnd;
  }

  const count = rows * cols;
  const pixels = new Int16Array(count);
  if (pixelOffset >= 0 && pixelLen > 0) {
    for (let i = 0; i < count; i++) {
      let raw = 0;
      if (bitsAllocated <= 8) {
        if (pixelOffset + i < bytes.byteLength) raw = dv.getUint8(pixelOffset + i);
      } else {
        const p = pixelOffset + i * 2;
        if (p + 1 < bytes.byteLength) {
          raw = pixelRepresentation === 1 ? dv.getInt16(p, true) : dv.getUint16(p, true);
        }
      }
      pixels[i] = Math.round(clamp(raw * slope + intercept, -2048, 4096));
    }
  }

  return {
    rows,
    cols,
    pixelSpacing,
    sliceThickness,
    ipp,
    sliceLocation,
    slope,
    intercept,
    bitsAllocated,
    pixelRepresentation,
    patientName,
    pixels,
  };
}

/** Pure-TS multi-slice DICOM series parser -> 3D CardiacCtaVolume */
export async function parseDicomSeriesFiles(
  files: Array<{ name: string; buffer: ArrayBuffer }> | File[]
): Promise<CardiacCtaVolume> {
  const buffers: Array<{ name: string; buffer: ArrayBuffer }> = [];
  for (const f of files) {
    if ('arrayBuffer' in f && typeof f.arrayBuffer === 'function') {
      buffers.push({ name: f.name, buffer: await f.arrayBuffer() });
    } else {
      buffers.push(f as { name: string; buffer: ArrayBuffer });
    }
  }
  if (buffers.length === 0) {
    throw new Error('No DICOM files provided.');
  }

  const slices = buffers.map((b) => parseSingleDicomBuffer(b.buffer));
  slices.sort((a, b) => a.sliceLocation - b.sliceLocation);

  const nx = slices[0].cols;
  const ny = slices[0].rows;
  const nz = slices.length;
  const sx = slices[0].pixelSpacing[1] || 1.0;
  const sy = slices[0].pixelSpacing[0] || 1.0;
  const sz =
    nz > 1
      ? Math.max(0.4, Math.abs(slices[nz - 1].sliceLocation - slices[0].sliceLocation) / (nz - 1))
      : slices[0].sliceThickness;

  const data = new Int16Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) {
    const src = slices[k].pixels;
    const sliceOffset = k * nx * ny;
    const copyLen = Math.min(nx * ny, src.length);
    for (let i = 0; i < copyLen; i++) {
      data[sliceOffset + i] = src[i];
    }
  }

  return {
    dims: [nx, ny, nz],
    spacingMm: [sx, sy, sz],
    originMm: [slices[0].ipp[0], slices[0].ipp[1], slices[0].ipp[2]],
    data,
    format: 'DICOM',
    patientLabel: slices[0].patientName,
  };
}

/** Extracts an Axial, Coronal, or Sagittal 2D RGBA window/leveled MPR slice for live canvas preview */
export function extractMprSlice(
  volume: CardiacCtaVolume,
  axis: 'axial' | 'coronal' | 'sagittal',
  index: number,
  windowWidth = 800,
  windowCenter = 250
): { width: number; height: number; rgba: Uint8ClampedArray; sliceMm: number } {
  const [nx, ny, nz] = volume.dims;
  const [sx, sy, sz] = volume.spacingMm;
  const [ox, oy, oz] = volume.originMm;
  const lo = windowCenter - windowWidth * 0.5;
  const invW = 255 / Math.max(1, windowWidth);

  let width = nx;
  let height = ny;
  let sliceMm = 0;
  if (axis === 'axial') {
    const k = clamp(Math.round(index), 0, nz - 1);
    width = nx;
    height = ny;
    sliceMm = oz + k * sz;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const hu = volume.data[x + y * nx + k * nx * ny];
        const g = Math.round(clamp((hu - lo) * invW, 0, 255));
        const off = (y * width + x) * 4;
        rgba[off] = g;
        rgba[off + 1] = g;
        rgba[off + 2] = g;
        rgba[off + 3] = 255;
      }
    }
    return { width, height, rgba, sliceMm };
  }

  if (axis === 'coronal') {
    const j = clamp(Math.round(index), 0, ny - 1);
    width = nx;
    height = nz;
    sliceMm = oy + j * sy;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let row = 0; row < height; row++) {
      const k = nz - 1 - row; // Superior (+Z) at top of image
      for (let x = 0; x < width; x++) {
        const hu = volume.data[x + j * nx + k * nx * ny];
        const g = Math.round(clamp((hu - lo) * invW, 0, 255));
        const off = (row * width + x) * 4;
        rgba[off] = g;
        rgba[off + 1] = g;
        rgba[off + 2] = g;
        rgba[off + 3] = 255;
      }
    }
    return { width, height, rgba, sliceMm };
  }

  // Sagittal
  const i = clamp(Math.round(index), 0, nx - 1);
  width = ny;
  height = nz;
  sliceMm = ox + i * sx;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const k = nz - 1 - row;
    for (let y = 0; y < width; y++) {
      const hu = volume.data[i + y * nx + k * nx * ny];
      const g = Math.round(clamp((hu - lo) * invW, 0, 255));
      const off = (row * width + y) * 4;
      rgba[off] = g;
      rgba[off + 1] = g;
      rgba[off + 2] = g;
      rgba[off + 3] = 255;
    }
  }
  return { width, height, rgba, sliceMm };
}

/** Builds a smooth beating CoronaryGraph from clicked 3D MPR waypoints, sampling local CTA HU for RVD & calcium */
export function buildCoronaryGraphFromMprWaypoints(
  volume: CardiacCtaVolume,
  waypointsMm: Vec3[],
  targetSystem: 'LCA' | 'RCA' = 'LCA'
): { graph: CoronaryGraph; estimatedRvdMm: number; estimatedCalciumArcDeg: number } {
  const [nx, ny, nz] = volume.dims;
  const [sx, sy, sz] = volume.spacingMm;
  const [ox, oy, oz] = volume.originMm;

  const sampleHu = (p: Vec3): number => {
    const ix = clamp(Math.round((p.x - ox) / sx), 0, nx - 1);
    const iy = clamp(Math.round((p.y - oy) / sy), 0, ny - 1);
    const iz = clamp(Math.round((p.z - oz) / sz), 0, nz - 1);
    return volume.data[ix + iy * nx + iz * nx * ny];
  };

  let calcHits = 0;
  const radii: number[] = [];
  for (let w = 0; w < waypointsMm.length; w++) {
    const p = waypointsMm[w];
    let brightVox = 0;
    let calcVox = 0;
    for (let dx = -3; dx <= 3; dx += 1.5) {
      for (let dy = -3; dy <= 3; dy += 1.5) {
        const hu = sampleHu({ x: p.x + dx, y: p.y + dy, z: p.z });
        if (hu >= 260) brightVox++;
        if (hu >= 550) calcVox++;
      }
    }
    if (calcVox > 0) calcHits++;
    const estR = clamp(0.95 + Math.sqrt(brightVox) * 0.22, 1.1, 2.2);
    radii.push(estR);
  }

  const parsed: ParsedCenterlineData = {
    points: waypointsMm,
    polylines: [waypointsMm.map((_, i) => i)],
    radiiMm: radii,
    detectedUnit: 'mm',
    detectedOrientation: 'lps',
    sourceFormat: 'VTP',
    vertexCount: waypointsMm.length,
  };

  const graph = buildCoronaryGraphFromCenterlinePoints(parsed, {
    targetSystem,
    unitOverride: 'mm',
    orientationOverride: 'lps',
  });
  const meanR = radii.length > 0 ? radii.reduce((a, b) => a + b, 0) / radii.length : 1.5;
  const estimatedRvdMm = Number(clamp(meanR * 2, 2.2, 4.2).toFixed(2));
  const estimatedCalciumArcDeg = calcHits > 0 ? clamp(90 + calcHits * 45, 90, 270) : 45;

  return { graph, estimatedRvdMm, estimatedCalciumArcDeg };
}

// ============================================================================
// A3. 2D Diagnostic Angiogram Caliper Unprojector (5F/6F/7F -> 3D Epicardial LPS)
// ============================================================================
export interface AngioTraceInput {
  imageWidth: number;
  imageHeight: number;
  /** Two pixel endpoints dragged across the visible guiding catheter tip */
  caliperPx: [{ x: number; y: number }, { x: number; y: number }];
  catheterFrench: 5 | 6 | 7;
  laoRaoDeg: number;
  cranCaudDeg: number;
  vesselPointsPx: Array<{ x: number; y: number }>;
  sideBranchPointsPx?: Array<{ x: number; y: number }>;
  lesionStartIdx: number;
  lesionEndIdx: number;
  stenosisPct: number;
  targetSystem: 'LCA' | 'RCA';
}

export function buildCoronaryGraphFromAngioTrace(input: AngioTraceInput): {
  graph: CoronaryGraph;
  mmPerPx: number;
  lesionAnchorNodeId: string;
  lesionLengthMm: number;
  estimatedRvdMm: number;
} {
  const catheterOdMm = input.catheterFrench === 5 ? 1.67 : input.catheterFrench === 7 ? 2.33 : 2.0;
  const calDistPx = Math.max(
    2,
    Math.hypot(
      input.caliperPx[1].x - input.caliperPx[0].x,
      input.caliperPx[1].y - input.caliperPx[0].y
    )
  );
  const mmPerPx = clamp(catheterOdMm / calDistPx, 0.05, 0.85);

  // Build C-arm orthonormal camera basis (right, up, viewDir) in DICOM LPS mm
  const laoRad = (input.laoRaoDeg * Math.PI) / 180;
  const cranRad = (input.cranCaudDeg * Math.PI) / 180;

  // Forward ray from detector toward X-ray source
  const viewDir: Vec3 = {
    x: -Math.sin(laoRad) * Math.cos(cranRad),
    y: Math.cos(laoRad) * Math.cos(cranRad),
    z: -Math.sin(cranRad),
  };
  // Screen right (+u) & screen up (+v) in LPS
  const rightVec: Vec3 = { x: Math.cos(laoRad), y: Math.sin(laoRad), z: 0 };
  const upVec = vCross(viewDir, rightVec);
  const upLen = Math.hypot(upVec.x, upVec.y, upVec.z) || 1;
  upVec.x /= upLen;
  upVec.y /= upLen;
  upVec.z /= upLen;

  const ptsPx = input.vesselPointsPx;
  const anchorPx = ptsPx[0] ?? { x: input.imageWidth * 0.5, y: input.imageHeight * 0.25 };
  const ostPos: Vec3 =
    input.targetSystem === 'RCA' ? { x: -12, y: -13, z: 15 } : { x: 14, y: 6, z: 14 };

  // Unproject 2D pixel trace onto a gently curving 3D epicardial heart sphere (R ~ 52 mm)
  const unprojectList = (list: Array<{ x: number; y: number }>, origin3d: Vec3, refPx: { x: number; y: number }): Vec3[] => {
    return list.map((p, idx) => {
      const duMm = (p.x - refPx.x) * mmPerPx;
      const dvMm = -(p.y - refPx.y) * mmPerPx; // Canvas Y down -> LPS +Z up
      const frac = idx / Math.max(1, list.length - 1);
      // Curving epicardial depth wrap around LV/RV anterior ellipsoid
      const depthCurveMm = -18 * Math.sin(frac * Math.PI * 0.85);
      return {
        x: origin3d.x + rightVec.x * duMm + upVec.x * dvMm + viewDir.x * depthCurveMm,
        y: origin3d.y + rightVec.y * duMm + upVec.y * dvMm + viewDir.y * depthCurveMm,
        z: origin3d.z + rightVec.z * duMm + upVec.z * dvMm + viewDir.z * depthCurveMm,
      };
    });
  };

  const mainPts3d = unprojectList(ptsPx, ostPos, anchorPx);
  const mainRadii = mainPts3d.map((_, i) => 1.7 - (i / Math.max(1, mainPts3d.length - 1)) * 0.75);

  const allPoints = [...mainPts3d];
  const allRadii = [...mainRadii];
  const polylines: number[][] = [mainPts3d.map((_, i) => i)];

  // Optional side branch attached at nearest main point
  if (input.sideBranchPointsPx && input.sideBranchPointsPx.length >= 2) {
    const sbStart = input.sideBranchPointsPx[0];
    let bestMainIdx = 0;
    let bestD = Infinity;
    for (let i = 0; i < ptsPx.length; i++) {
      const d = Math.hypot(ptsPx[i].x - sbStart.x, ptsPx[i].y - sbStart.y);
      if (d < bestD) {
        bestD = d;
        bestMainIdx = i;
      }
    }
    const sb3d = unprojectList(input.sideBranchPointsPx, mainPts3d[bestMainIdx], sbStart);
    const sbLine: number[] = [bestMainIdx];
    for (let k = 1; k < sb3d.length; k++) {
      const idx = allPoints.length;
      allPoints.push(sb3d[k]);
      allRadii.push(1.15 - (k / sb3d.length) * 0.4);
      sbLine.push(idx);
    }
    polylines.push(sbLine);
  }

  const graph = buildCoronaryGraphFromCenterlinePoints(
    {
      points: allPoints,
      polylines,
      radiiMm: allRadii,
      detectedUnit: 'mm',
      detectedOrientation: 'lps',
      sourceFormat: 'VTP',
      vertexCount: allPoints.length,
    },
    { targetSystem: input.targetSystem, unitOverride: 'mm', orientationOverride: 'lps' }
  );

  // Locate lesion anchor & physical lesion length on the resampled main trunk
  const mainPrefix = input.targetSystem === 'RCA' ? 'rca_' : 'lad_';
  const mainNodes = graph.orderedNodeIds
    .filter((id) => id.startsWith(mainPrefix))
    .sort((a, b) => graph.nodes[a].arcLengthFromRoot - graph.nodes[b].arcLengthFromRoot);

  const sIdx = clamp(Math.min(input.lesionStartIdx, input.lesionEndIdx), 0, Math.max(0, ptsPx.length - 1));
  const eIdx = clamp(Math.max(input.lesionStartIdx, input.lesionEndIdx), sIdx, Math.max(0, ptsPx.length - 1));
  const midFrac = ((sIdx + eIdx) * 0.5) / Math.max(1, ptsPx.length - 1);
  const anchorIdx = clamp(Math.round(midFrac * (mainNodes.length - 1)), 1, Math.max(1, mainNodes.length - 4));
  const lesionAnchorNodeId = mainNodes[anchorIdx] ?? graph.targetOstiumNodeId;

  let rawLesionLenMm = 0;
  for (let i = sIdx; i < eIdx; i++) {
    rawLesionLenMm += vDist(mainPts3d[i], mainPts3d[i + 1]);
  }
  const lesionLengthMm = Number(clamp(rawLesionLenMm || 16, 8, 36).toFixed(1));

  return {
    graph,
    mmPerPx: Number(mmPerPx.toFixed(4)),
    lesionAnchorNodeId,
    lesionLengthMm,
    estimatedRvdMm: 3.1,
  };
}

// ============================================================================
// B. 60-Second Upcoming Case Builder, Clone & Modify, .vasa.json & localStorage
// ============================================================================
export interface UpcomingCaseDraft {
  id?: string;
  title?: string;
  caseCode: string;
  templateId: AnatomyTemplateId;
  patientAge: number;
  patientSex: 'M' | 'F';
  accessRoute: 'Right Radial (6F)' | 'Right Femoral (6F)';
  baselineHrBpm: number;
  baselineBpSys: number;
  baselineBpDia: number;
  lvefPct: number;
  egfrMlMin: number;
  scctSegment: ScctSegmentNumber;
  morphology: CoronaryLesionState['morphology'];
  stenosisPct: number;
  lengthMm: number;
  rvdMm: number;
  calcificationArcDeg: number;
  calcificationThicknessMm: number;
  thrombusBurden: number;
  isBifurcation?: boolean;
  medinaClass?: MedinaClass;
  bifurcationAngleDeg?: number;
  isCto?: boolean;
  ctoBluntStump?: boolean;
  recommendedGuide?: CardiacCase['recommendedGuide'];
  scheduledAtLabel?: string;
  operatorNotes?: string;
  clonedFromCaseId?: string;
  /** Optional custom graph supplied directly from Mode A (3D mesh / CTA MPR / 2D angio trace) */
  customGraph?: CoronaryGraph;
  customSourceKind?: CaseSourceKind;
  customRepositoryLabel?: string;
  referenceAngioImageUrl?: string;
  customPins?: AnatomicalCalloutPin[];
}

function getChainPrefixForScct(segment: ScctSegmentNumber, templateId: AnatomyTemplateId): string {
  if (templateId === 'post_cabg' && (segment === 1 || segment === 2 || segment === 3)) {
    return 'svg';
  }
  const meta = SCCT_SEGMENT_CATALOG[segment];
  if (meta.territory === 'RCA') return 'rca';
  if (meta.territory === 'LCx') return 'lcx';
  return 'lad';
}

function getRelArcTargetForScct(segment: ScctSegmentNumber): number {
  switch (segment) {
    case 5:
      return 16;
    case 1:
    case 6:
    case 11:
      return 26;
    case 2:
    case 7:
    case 12:
    case 13:
      return 44;
    case 3:
    case 8:
    case 14:
      return 64;
    default:
      return 38;
  }
}

export function buildUpcomingCardiacCase(draft: UpcomingCaseDraft): CardiacCase {
  const segMeta = SCCT_SEGMENT_CATALOG[draft.scctSegment];
  const tpl =
    ANATOMY_TEMPLATES.find((t) => t.id === draft.templateId) ?? ANATOMY_TEMPLATES[0];

  const targetSystem = segMeta.targetSystem;
  const targetTerritory = segMeta.territory === 'LMCA' ? 'LAD' : segMeta.territory;

  const graph =
    draft.customGraph ??
    buildGraphFromRealTree(tpl.treeKey as RealLibraryTreeKey, targetSystem, {
      targetTerritory,
      targetOstiumOverride:
        draft.templateId === 'post_cabg' && targetSystem === 'RCA' ? 'svg_0' : undefined,
      anatomyTemplateId: draft.templateId,
    });

  const dominance = graph.dominance ?? tpl.dominance;
  const ostArc = graph.nodes[graph.targetOstiumNodeId]?.arcLengthFromRoot ?? 0;

  // Locate target vessel chain for lesion placement
  const preferredPrefix = getChainPrefixForScct(draft.scctSegment, draft.templateId);
  let chain = graph.orderedNodeIds
    .filter((id) => id.startsWith(`${preferredPrefix}_`) && graph.nodes[id].zone !== 'aorta_root')
    .sort((a, b) => graph.nodes[a].arcLengthFromRoot - graph.nodes[b].arcLengthFromRoot);
  if (chain.length < 4) {
    chain = graph.orderedNodeIds
      .filter((id) => graph.nodes[id].isTargetTerritory && graph.nodes[id].zone !== 'aorta_root')
      .sort((a, b) => graph.nodes[a].arcLengthFromRoot - graph.nodes[b].arcLengthFromRoot);
  }

  const relTarget = getRelArcTargetForScct(draft.scctSegment);
  let anchorNodeId = chain[Math.min(3, Math.max(0, chain.length - 1))] ?? graph.targetOstiumNodeId;
  let bestDiff = Infinity;
  const maxIdx = Math.max(1, chain.length - 6);
  for (let i = 1; i <= maxIdx; i++) {
    const rel = graph.nodes[chain[i]].arcLengthFromRoot - ostArc;
    const diff = Math.abs(rel - relTarget);
    if (diff < bestDiff) {
      bestDiff = diff;
      anchorNodeId = chain[i];
    }
  }

  const centerArcMm = graph.nodes[anchorNodeId].arcLengthFromRoot;
  const lengthMm = clamp(draft.lengthMm, 8, 38);
  const coveredNodeIds = chain.filter(
    (id) => Math.abs(graph.nodes[id].arcLengthFromRoot - centerArcMm) <= lengthMm * 0.5
  );
  if (!coveredNodeIds.includes(anchorNodeId)) coveredNodeIds.push(anchorNodeId);
  coveredNodeIds.sort((a, b) => graph.nodes[a].arcLengthFromRoot - graph.nodes[b].arcLengthFromRoot);

  // Detect optional nearby side branch if bifurcation enabled
  let sideBranchNodeId: string | undefined;
  if (draft.isBifurcation) {
    for (const cid of coveredNodeIds) {
      const ch = graph.nodes[cid]?.childrenIds ?? [];
      const sb = ch.find((id) => !chain.includes(id));
      if (sb) {
        sideBranchNodeId = sb;
        break;
      }
    }
  }

  const stenosisPct = clamp(Math.round(draft.stenosisPct), 30, 100);
  const rvdMm = Number(clamp(draft.rvdMm, 2.0, 5.0).toFixed(2));
  const initialLesion: CoronaryLesionState = {
    anchorNodeId,
    coveredNodeIds,
    centerArcMm,
    lengthMm,
    referenceDiameterMm: rvdMm,
    percentDiameterStenosis: stenosisPct,
    initialStenosisPct: stenosisPct,
    calcificationArcDeg: clamp(Math.round(draft.calcificationArcDeg), 0, 360),
    calcificationThicknessMm: Number(clamp(draft.calcificationThicknessMm, 0.1, 1.2).toFixed(2)),
    calciumFractured: false,
    thrombusBurden: Number(clamp(draft.thrombusBurden, 0, 1).toFixed(2)),
    morphology: draft.morphology,
    preDilated: false,
    stented: false,
    stentExpansionPct: 0,
    stentMalappositionMm: 0,
    postDilated: false,
    sideBranchNodeId,
    sideBranchJailed: false,
  };

  const fujino = computeFujinoScore(
    initialLesion.calcificationArcDeg,
    initialLesion.calcificationThicknessMm,
    lengthMm
  );
  const jCto = draft.isCto
    ? computeJCtoScore({
        bluntStump: Boolean(draft.ctoBluntStump),
        calcification: initialLesion.calcificationArcDeg >= 120,
        bendGe45Deg: draft.templateId === 'shepherds_crook',
        lengthGe15Mm: lengthMm >= 15,
      })
    : undefined;
  const syntax = computeSyntaxIScore({
    scctSegment: draft.scctSegment,
    dominance,
    stenosisPct,
    lengthMm,
    calcificationArcDeg: initialLesion.calcificationArcDeg,
    thrombusBurden: initialLesion.thrombusBurden,
    medinaClass: draft.isBifurcation ? draft.medinaClass ?? '1,1,0' : undefined,
    bifurcationAngleDeg: draft.isBifurcation ? draft.bifurcationAngleDeg ?? 58 : undefined,
    isAortoOstial: segMeta.isAortoOstial,
    severeTortuosity: draft.templateId === 'shepherds_crook',
    isCto: draft.isCto,
    ctoAgeGt3Mo: draft.isCto,
    ctoBluntStump: draft.ctoBluntStump,
  });
  const accAhaClass = deriveAccAhaClass({
    lengthMm,
    stenosisPct,
    calcificationArcDeg: initialLesion.calcificationArcDeg,
    thrombusBurden: initialLesion.thrombusBurden,
    medinaClass: draft.isBifurcation ? draft.medinaClass : undefined,
    isAortoOstial: segMeta.isAortoOstial,
    severeTortuosity: draft.templateId === 'shepherds_crook',
    isCto: draft.isCto,
  });
  const qca = computeQcaLandingMetrics(graph, initialLesion);
  const phys = estimateBaselinePhysiology(stenosisPct, lengthMm, rvdMm);

  const lesionAnnotation = {
    scctSegment: draft.scctSegment,
    scctLabel: formatScctLabel(draft.scctSegment),
    syntaxSegmentId: segMeta.syntaxSegmentId,
    accAhaClass,
    medinaClass: draft.isBifurcation ? draft.medinaClass ?? '1,1,0' : undefined,
    bifurcationAngleDeg: draft.isBifurcation ? draft.bifurcationAngleDeg ?? 58 : undefined,
    fujinoCalciumScore: fujino,
    jCto,
    syntax,
    qca,
    baselineExpectedIfr: phys.expectedIfr,
    baselineExpectedFfr: phys.expectedFfr,
  };

  const calloutPins = autoGenerateCalloutPins(
    graph,
    initialLesion,
    lesionAnnotation,
    draft.customPins
  );

  const shouldDeferPci = stenosisPct <= 60 && phys.expectedFfr > 0.8 && !draft.isCto;
  const contrastBudgetMl = computeContrastBudgetMl(draft.egfrMlMin);
  const recommendedGuide: CardiacCase['recommendedGuide'] =
    draft.recommendedGuide ??
    (targetSystem === 'RCA'
      ? draft.templateId === 'shepherds_crook'
        ? '6F AL1'
        : '6F JR4'
      : '6F EBU 3.5');

  const safeCode = (draft.caseCode || 'UPCOMING-01').trim();
  const id =
    draft.id ??
    `upcoming-${safeCode.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-4)}`;

  const title =
    draft.title?.trim() ||
    `${safeCode} — ${segMeta.name} (${stenosisPct}% ${draft.isCto ? 'CTO' : segMeta.abbr})`;

  const sourceKind: CaseSourceKind = draft.customSourceKind ?? 'USER_CASE_BUILDER';

  return {
    id,
    title,
    shortTitle: `${safeCode} · ${segMeta.abbr} ${stenosisPct}%`,
    clinicalSyndrome: draft.isCto
      ? 'CTO PCI'
      : shouldDeferPci
      ? 'Physiology Deferral'
      : 'Upcoming Rehearsal',
    urgencyTag: draft.isCto || draft.isBifurcation || fujino >= 3 ? 'COMPLEX' : shouldDeferPci ? 'PHYSIOLOGY' : 'ELECTIVE',
    patientAge: clamp(Math.round(draft.patientAge), 18, 99),
    patientSex: draft.patientSex,
    presentation:
      draft.operatorNotes?.trim() ||
      `${draft.patientAge}${draft.patientSex} upcoming rehearsal (${safeCode}) targeting ${segMeta.name} (${formatScctLabel(draft.scctSegment)}, ${stenosisPct}% stenosis, RVD ${rvdMm.toFixed(1)} mm, eGFR ${draft.egfrMlMin} mL/min).`,
    ecgSummary: `Baseline HR ${draft.baselineHrBpm} bpm · BP ${draft.baselineBpSys}/${draft.baselineBpDia} mmHg`,
    baselineStElevationMm: draft.thrombusBurden >= 0.75 && stenosisPct >= 95 ? 2.5 : 0,
    troponinLabel: draft.thrombusBurden >= 0.7 ? 'hs-TnI Elevated (ACS)' : 'hs-TnI Baseline',
    lvefPct: clamp(Math.round(draft.lvefPct), 15, 75),
    accessRoute: draft.accessRoute,
    recommendedGuide,
    recommendedStentLabel: shouldDeferPci
      ? 'Defer PCI (OMT if FFR > 0.80)'
      : `${(Math.round(rvdMm * 4) / 4).toFixed(2)}×${qca.recommendedStentLengthMm} mm DES`,
    targetVesselLabel: `${segMeta.name} (${formatScctLabel(draft.scctSegment)})`,
    shouldDeferPci,
    defaultView: pickOptimalWorkingView(draft.scctSegment),
    graph,
    initialLesion,
    preOpHighlights: [
      `SYNTAX I ${syntax.totalScore} (${syntax.tier}) · Fujino Ca²⁺ ${fujino}/4 · ACC/AHA Type ${accAhaClass}`,
      `Renal contrast ceiling ${contrastBudgetMl} mL (3× eGFR ${draft.egfrMlMin}) · Est. iFR ${phys.expectedIfr.toFixed(2)} / FFR ${phys.expectedFfr.toFixed(2)}`,
      draft.operatorNotes?.trim() || `Prox LZ ${qca.rvdProxMm.toFixed(1)} mm → Dist LZ ${qca.rvdDistMm.toFixed(1)} mm · Recommended DES ${qca.recommendedStentLengthMm} mm`,
    ],
    provenance: {
      sourceKind,
      isRealHumanAnatomy: true,
      repositoryLabel: draft.customRepositoryLabel ?? `Local Rehearsal (${tpl.shortLabel})`,
      sourceSubjectId: safeCode,
      licenseLabel: 'Local Device Only (Zero PHI Upload)',
      geometrySummary: `${graph.orderedNodeIds.length} nodes · ${dominance} dominance`,
      clonedFromCaseId: draft.clonedFromCaseId,
    },
    patientProfile: {
      caseCode: safeCode,
      dominance,
      baselineHrBpm: clamp(Math.round(draft.baselineHrBpm), 42, 130),
      baselineBpSys: clamp(Math.round(draft.baselineBpSys), 80, 200),
      baselineBpDia: clamp(Math.round(draft.baselineBpDia), 45, 115),
      egfrMlMin: clamp(Math.round(draft.egfrMlMin), 15, 120),
      contrastBudgetMl,
      scheduledAtLabel: draft.scheduledAtLabel?.trim() || 'Upcoming Schedule',
      operatorNotes: draft.operatorNotes?.trim(),
    },
    lesionAnnotation,
    calloutPins,
    isUpcomingCase: true,
    referenceAngioImageUrl: draft.referenceAngioImageUrl,
  };
}

/** Creates an editable UpcomingCaseDraft pre-filled from any built-in real human case ("Clone & Modify") */
export function cloneCaseForRehearsal(sourceCase: CardiacCase): UpcomingCaseDraft {
  const ann = sourceCase.lesionAnnotation;
  const prof = sourceCase.patientProfile;
  const les = sourceCase.initialLesion;
  return {
    caseCode: `${prof?.caseCode ?? sourceCase.id.slice(0, 8).toUpperCase()}-MOD`,
    templateId: sourceCase.graph.anatomyTemplateId ?? 'right_dom',
    patientAge: sourceCase.patientAge,
    patientSex: sourceCase.patientSex,
    accessRoute: sourceCase.accessRoute,
    baselineHrBpm: prof?.baselineHrBpm ?? 72,
    baselineBpSys: prof?.baselineBpSys ?? 128,
    baselineBpDia: prof?.baselineBpDia ?? 76,
    lvefPct: sourceCase.lvefPct,
    egfrMlMin: prof?.egfrMlMin ?? 65,
    scctSegment: ann?.scctSegment ?? 7,
    morphology: les.morphology,
    stenosisPct: les.initialStenosisPct,
    lengthMm: les.lengthMm,
    rvdMm: les.referenceDiameterMm,
    calcificationArcDeg: les.calcificationArcDeg,
    calcificationThicknessMm: les.calcificationThicknessMm,
    thrombusBurden: les.thrombusBurden,
    isBifurcation: Boolean(ann?.medinaClass || les.sideBranchNodeId),
    medinaClass: ann?.medinaClass,
    bifurcationAngleDeg: ann?.bifurcationAngleDeg,
    isCto: Boolean(ann?.jCto),
    ctoBluntStump: ann?.jCto?.bluntStump,
    recommendedGuide: sourceCase.recommendedGuide,
    scheduledAtLabel: 'Rehearsal Variation',
    operatorNotes: prof?.operatorNotes ?? sourceCase.presentation,
    clonedFromCaseId: sourceCase.id,
    customGraph: sourceCase.graph,
    customSourceKind: sourceCase.provenance?.sourceKind ?? 'USER_CASE_BUILDER',
    customRepositoryLabel: `Cloned from ${sourceCase.provenance?.sourceSubjectId ?? sourceCase.shortTitle}`,
  };
}

interface VasaCasePackageV1 {
  schemaVersion: 'vasa.case.v1' | 'corovist.case.v1';
  exportedAtIso: string;
  cardiacCase: CardiacCase;
}

export function exportCasePackageJson(cardiacCase: CardiacCase): string {
  const pkg: VasaCasePackageV1 = {
    schemaVersion: 'vasa.case.v1',
    exportedAtIso: new Date().toISOString(),
    cardiacCase: { ...cardiacCase, isUpcomingCase: true },
  };
  return JSON.stringify(pkg, null, 2);
}

export function importCasePackageJson(jsonText: string): CardiacCase {
  const parsed = JSON.parse(jsonText) as Partial<VasaCasePackageV1 | CoroVistCasePackageV1>;
  const validSchema =
    parsed?.schemaVersion === 'vasa.case.v1' || parsed?.schemaVersion === 'corovist.case.v1';
  if (!validSchema || !parsed.cardiacCase) {
    throw new Error(
      'Invalid Vasa case package: expected schemaVersion "vasa.case.v1" or legacy "corovist.case.v1".'
    );
  }
  const c = parsed.cardiacCase;
  if (!c.id || !c.graph || !c.graph.nodes || !c.graph.rootNodeId || !c.initialLesion) {
    throw new Error('Vasa case package is missing required coronary graph or lesion fields.');
  }
  return { ...c, isUpcomingCase: true };
}

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return (globalThis as unknown as { localStorage: Storage }).localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadUpcomingCases(): CardiacCase[] {
  const ls = getSafeLocalStorage();
  if (!ls) return [];
  try {
    const raw = ls.getItem(UPCOMING_CASES_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter(
      (item): item is CardiacCase =>
        Boolean(item && typeof item === 'object' && item.id && item.graph && item.initialLesion)
    );
  } catch {
    return [];
  }
}

export function saveUpcomingCase(cardiacCase: CardiacCase): CardiacCase[] {
  const existing = loadUpcomingCases().filter((c) => c.id !== cardiacCase.id);
  const next = [{ ...cardiacCase, isUpcomingCase: true }, ...existing].slice(0, 12);
  const ls = getSafeLocalStorage();
  if (ls) {
    try {
      ls.setItem(UPCOMING_CASES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Keep trimmed subset if quota tight
      ls.setItem(UPCOMING_CASES_STORAGE_KEY, JSON.stringify(next.slice(0, 4)));
    }
  }
  return next;
}

export function deleteUpcomingCase(caseId: string): CardiacCase[] {
  const next = loadUpcomingCases().filter((c) => c.id !== caseId);
  const ls = getSafeLocalStorage();
  if (ls) {
    try {
      ls.setItem(UPCOMING_CASES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }
  return next;
}
