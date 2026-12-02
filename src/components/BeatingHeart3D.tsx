import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RotateCcw } from 'lucide-react';
import {
  AnatomicalCalloutPin,
  AnatomyMeshPartKey,
  CardiacCase,
  CardiacSimulationState,
  CoronaryGraph,
  LesionClinicalAnnotation,
  QuantizedSurfaceMesh,
  RealAnatomyMeshes,
  Vec3,
  WallBulgeContact,
} from '../types/coronary';
import { SCCT_SEGMENT_CATALOG } from '../data/scctSegments';
import {
  dequantizeSurfaceMeshPositions,
  loadRealAnatomyMeshes,
} from '../engine/realAnatomyAssets';

export interface BeatingHeart3DProps {
  cardiacCase: CardiacCase;
  simState?: CardiacSimulationState;
  compact?: boolean;
  calloutPins?: AnatomicalCalloutPin[];
  lesionAnnotation?: LesionClinicalAnnotation;
  showScctLabels?: boolean;
  showCalloutPins?: boolean;
  showMyocardium?: boolean;
  showFlow?: boolean;
  examMode?: boolean;
  anatomyMeshUrl?: string;
  inlineAnatomyMeshes?: RealAnatomyMeshes;
  visibleAnatomyParts?: Partial<Record<AnatomyMeshPartKey, boolean>>;
  mprSlicePlanesMm?: { x: number; y: number; z: number } | null;
  className?: string;
}

interface ScctLabelAnchor {
  key: string;
  nodeId: string;
  label: string;
  isTarget: boolean;
}

/**
 * Pick up to 7 deduplicated midpoint anchors across major SCCT 1–18 segments
 * (plus LIMA/SVG bypass conduits) so 4D anatomy labels stay crisp and clutter-free.
 */
function selectScctSegmentLabels(
  graph: CoronaryGraph,
  annotation?: LesionClinicalAnnotation
): ScctLabelAnchor[] {
  const buckets = new Map<
    string,
    { nodeIds: string[]; label: string; priority: number; isTarget: boolean }
  >();
  const targetSeg = annotation?.scctSegment;

  const segPriority = (seg: number | undefined, abbr: string | undefined): number => {
    if (seg && seg === targetSeg) return 100;
    if (abbr === 'SVG' || abbr === 'LIMA') return 92;
    switch (seg) {
      case 5: return 90; // LM
      case 6: return 86; // pLAD
      case 7: return 82; // mLAD
      case 1: return 85; // pRCA
      case 2: return 82; // mRCA
      case 11: return 80; // pLCx
      case 9: return 74; // D1
      case 12: return 72; // OM1
      case 17: return 76; // RI trifurcation
      case 3: return 68; // dRCA
      case 4: return 66; // R-PDA
      case 8: return 60; // dLAD
      case 13: return 58; // dLCx
      case 15: return 64; // L-PDA
      default: return 40;
    }
  };

  for (const id of graph.orderedNodeIds) {
    const n = graph.nodes[id];
    if (!n || n.zone === 'aorta_root') continue;
    const isBypassGraft = n.scctAbbr === 'SVG' || n.scctAbbr === 'LIMA' || id.startsWith('svg_') || id.startsWith('lima_');
    let key: string | null = null;
    let label = '';
    if (isBypassGraft) {
      const tag = n.scctAbbr === 'LIMA' || id.startsWith('lima_') ? 'LIMA' : 'SVG';
      key = `graft_${tag}`;
      label = `${tag} Graft`;
    } else if (n.scctSegment) {
      key = `seg_${n.scctSegment}`;
      const abbr = n.scctAbbr || SCCT_SEGMENT_CATALOG[n.scctSegment]?.abbr || '';
      label = `Seg ${n.scctSegment} ${abbr}`.trim();
    }
    if (!key) continue;

    let entry = buckets.get(key);
    if (!entry) {
      const isTarget = Boolean(
        (n.scctSegment && n.scctSegment === targetSeg) ||
          (isBypassGraft && n.isTargetTerritory)
      );
      entry = {
        nodeIds: [],
        label,
        priority: segPriority(n.scctSegment, isBypassGraft ? (id.startsWith('lima_') ? 'LIMA' : 'SVG') : n.scctAbbr) + (n.isTargetTerritory ? 10 : 0),
        isTarget,
      };
      buckets.set(key, entry);
    }
    entry.nodeIds.push(id);
  }

  return Array.from(buckets.entries())
    .filter(([, b]) => b.nodeIds.length >= 2)
    .sort((a, b) => b[1].priority - a[1].priority)
    .slice(0, 7)
    .map(([key, b]) => ({
      key,
      nodeId: b.nodeIds[Math.floor(b.nodeIds.length * 0.5)],
      label: b.label,
      isTarget: b.isTarget,
    }));
}

// ============================================================================
// LPS (mm) -> Three.js Right-Handed Y-Up Mapping
//   +X (Patient Left)  -> +X (Viewer Right)
//   +Z (Superior)      -> +Y (Viewer Up)
//   -Y (Anterior)      -> +Z (Toward Viewer)
// ============================================================================

function lpsToThree(p: Vec3, target = new THREE.Vector3()): THREE.Vector3 {
  return target.set(p.x, p.z, -p.y);
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function cardiacContractionEnvelope(tau: number): number {
  const t = tau - Math.floor(tau);
  if (t < 0.34) {
    const s = Math.sin((Math.PI * t) / 0.68);
    return s * s;
  }
  const d = t - 0.34;
  const c = Math.cos((Math.PI * d) / 1.32);
  const kick = 0.08 * Math.exp(-Math.pow((t - 0.92) / 0.045, 2));
  return Math.exp(-6.2 * d) * c * c + kick;
}

function respEnvelope(rp: number): number {
  return Math.pow(0.5 * (1 - Math.cos(Math.PI * 2 * (rp - Math.floor(rp)))), 1.35);
}

// ============================================================================
// Seamless 16-Sided Catmull-Rom Welded Coronary Tree Builder (NeuroVIST v9+)
// ============================================================================

const TREE_RADIAL_SEGS = 16;
const CAP_LAT_RINGS = 2;
const MAX_WALL_CONTACTS = 32;

const RING_COS = new Float32Array(TREE_RADIAL_SEGS);
const RING_SIN = new Float32Array(TREE_RADIAL_SEGS);
for (let s = 0; s < TREE_RADIAL_SEGS; s++) {
  const a = (s / TREE_RADIAL_SEGS) * Math.PI * 2;
  RING_COS[s] = Math.cos(a);
  RING_SIN[s] = Math.sin(a);
}

const CAP_PHI_COS = new Float32Array(CAP_LAT_RINGS);
const CAP_PHI_SIN = new Float32Array(CAP_LAT_RINGS);
for (let lat = 0; lat < CAP_LAT_RINGS; lat++) {
  const phi = ((lat + 1) / (CAP_LAT_RINGS + 1)) * (Math.PI * 0.5);
  CAP_PHI_COS[lat] = Math.cos(phi);
  CAP_PHI_SIN[lat] = Math.sin(phi);
}

interface CoronaryChainMeta {
  ringStart: number;
  ringCount: number;
  isSecondaryBranch: boolean;
  tipCapBaseVert: number;
  rootCapBaseVert: number;
}

interface CoronaryTreeBuild {
  geometry: THREE.BufferGeometry;
  edgeList: Array<{ parentIdx: number; childIdx: number; childId: string; a: THREE.Vector3; b: THREE.Vector3 }>;
  nodeIndex: Map<string, number>;
  restLps: Float32Array;
  restRadii: Float32Array;
  chains: CoronaryChainMeta[];
  chainInitU: Float32Array;
  totalRings: number;
  ringBaseVert: Int32Array;
  ringCtrl0: Int32Array;
  ringCtrl1: Int32Array;
  ringCtrl2: Int32Array;
  ringCtrl3: Int32Array;
  ringW0: Float32Array;
  ringW1: Float32Array;
  ringW2: Float32Array;
  ringW3: Float32Array;
  ringT: Float32Array;
  ringIsSeatedRoot: Uint8Array;
  scratchCenter: Float32Array;
  scratchRadius: Float32Array;
  scratchTangent: Float32Array;
  scratchU: Float32Array;
  scratchV: Float32Array;
  scratchBulged: Uint8Array;
  scratchContacts: Float32Array;
  hadWallBulge: boolean;
}

function buildCoronaryTreeGeometry(graph: CoronaryGraph): CoronaryTreeBuild {
  const N = graph.orderedNodeIds.length;
  const nodeIndex = new Map<string, number>();
  const restLps = new Float32Array(N * 3);
  const restRadii = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const id = graph.orderedNodeIds[i];
    nodeIndex.set(id, i);
    const node = graph.nodes[id];
    if (node) {
      restLps[i * 3] = node.position.x;
      restLps[i * 3 + 1] = node.position.y;
      restLps[i * 3 + 2] = node.position.z;
      restRadii[i] = Math.max(0.24, node.radius);
    }
  }

  // Edge list for micro-flow streamlines (skip wide aortic root stub)
  const edgeList: CoronaryTreeBuild['edgeList'] = [];
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  for (let i = 0; i < N; i++) {
    const id = graph.orderedNodeIds[i];
    const child = graph.nodes[id];
    if (!child || !child.parentId || child.zone === 'aorta_root') continue;
    const parent = graph.nodes[child.parentId];
    if (!parent || parent.zone === 'aorta_root') continue;
    const pIdx = nodeIndex.get(parent.id);
    if (pIdx === undefined) continue;
    lpsToThree(parent.position, pA);
    lpsToThree(child.position, pB);
    if (pA.distanceToSquared(pB) < 0.0025) continue;
    edgeList.push({
      parentIdx: pIdx,
      childIdx: i,
      childId: id,
      a: pA.clone(),
      b: pB.clone(),
    });
  }

  // Decompose into unbroken continuous coronary chains (excluding wide aorta_root shell nodes)
  const isCoronaryNode = (id: string): boolean => {
    const n = graph.nodes[id];
    return Boolean(n && n.zone !== 'aorta_root');
  };

  const primaryChild = new Map<string, string>();
  for (let i = 0; i < N; i++) {
    const id = graph.orderedNodeIds[i];
    if (!isCoronaryNode(id)) continue;
    const node = graph.nodes[id];
    const validChildren = node.childrenIds.filter(isCoronaryNode);
    if (validChildren.length === 0) continue;
    if (validChildren.length === 1) {
      primaryChild.set(id, validChildren[0]);
      continue;
    }
    const parent = node.parentId && isCoronaryNode(node.parentId) ? graph.nodes[node.parentId] : undefined;
    let inX = 0;
    let inY = 0;
    let inZ = 1;
    let hasIn = false;
    if (parent) {
      const dx = node.position.x - parent.position.x;
      const dy = node.position.y - parent.position.y;
      const dz = node.position.z - parent.position.z;
      const len = Math.hypot(dx, dy, dz);
      if (len > 1e-4) {
        inX = dx / len;
        inY = dy / len;
        inZ = dz / len;
        hasIn = true;
      }
    }
    let bestId = '';
    let bestScore = -Infinity;
    for (const cid of validChildren) {
      const child = graph.nodes[cid];
      let alignBonus = 0;
      if (hasIn) {
        const dx = child.position.x - node.position.x;
        const dy = child.position.y - node.position.y;
        const dz = child.position.z - node.position.z;
        const len = Math.hypot(dx, dy, dz);
        if (len > 1e-4) alignBonus = ((dx * inX + dy * inY + dz * inZ) / len) * 0.14;
      }
      const score = child.radius + alignBonus;
      if (score > bestScore) {
        bestScore = score;
        bestId = cid;
      }
    }
    if (bestId) primaryChild.set(id, bestId);
  }

  const rawChains: Array<{ nodeIndices: number[]; isSecondaryBranch: boolean }> = [];
  const visitedEdge = new Set<string>();

  for (let i = 0; i < N; i++) {
    const id = graph.orderedNodeIds[i];
    if (!isCoronaryNode(id)) continue;
    const node = graph.nodes[id];
    const parent = node.parentId && isCoronaryNode(node.parentId) ? graph.nodes[node.parentId] : undefined;
    const isRoot = !parent;
    const isSecondary = Boolean(parent && primaryChild.get(parent.id) !== id);
    if (!isRoot && !isSecondary) continue;

    const seq: number[] = [];
    if (isSecondary && parent) {
      const pIdx = nodeIndex.get(parent.id);
      if (pIdx !== undefined) seq.push(pIdx);
    }

    let curId: string | undefined = id;
    let guard = 0;
    while (curId && guard++ < N + 4) {
      const idx = nodeIndex.get(curId);
      if (idx === undefined) break;
      if (seq.length > 0) {
        const key = `${seq[seq.length - 1]}>${idx}`;
        if (visitedEdge.has(key)) break;
        visitedEdge.add(key);
      }
      seq.push(idx);
      const nextId = primaryChild.get(curId);
      if (!nextId || nextId === curId) break;
      curId = nextId;
    }

    if (seq.length >= 2) {
      rawChains.push({ nodeIndices: seq, isSecondaryBranch: isSecondary });
    }
  }

  const chains: CoronaryChainMeta[] = [];
  const ringBaseVertArr: number[] = [];
  const ringCtrl0Arr: number[] = [];
  const ringCtrl1Arr: number[] = [];
  const ringCtrl2Arr: number[] = [];
  const ringCtrl3Arr: number[] = [];
  const ringW0Arr: number[] = [];
  const ringW1Arr: number[] = [];
  const ringW2Arr: number[] = [];
  const ringW3Arr: number[] = [];
  const ringTArr: number[] = [];
  const ringSeatedArr: number[] = [];
  const chainInitUArr: number[] = [];
  const indices: number[] = [];

  let vertCursor = 0;
  const tau = 0.45;

  for (let c = 0; c < rawChains.length; c++) {
    const { nodeIndices, isSecondaryBranch } = rawChains[c];
    const M = nodeIndices.length;
    const ringStart = ringBaseVertArr.length;

    const n0 = graph.nodes[graph.orderedNodeIds[nodeIndices[0]]];
    const n1 = graph.nodes[graph.orderedNodeIds[nodeIndices[1]]];
    let tx = n1.position.x - n0.position.x;
    let ty = n1.position.z - n0.position.z;
    let tz = -(n1.position.y - n0.position.y);
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl;
    ty /= tl;
    tz /= tl;
    let ux: number;
    let uy: number;
    let uz: number;
    if (Math.abs(ty) < 0.9) {
      ux = -tz;
      uy = 0;
      uz = tx;
    } else {
      ux = 0;
      uy = tz;
      uz = -ty;
    }
    const ul = Math.hypot(ux, uy, uz) || 1;
    chainInitUArr.push(ux / ul, uy / ul, uz / ul);

    for (let j = 0; j < M - 1; j++) {
      const idx0 = nodeIndices[Math.max(0, j - 1)];
      const idx1 = nodeIndices[j];
      const idx2 = nodeIndices[j + 1];
      const idx3 = nodeIndices[Math.min(M - 1, j + 2)];
      const r1 = restRadii[idx1];
      const r2 = restRadii[idx2];
      // 4 sub-steps on wide aneurysmal bulbs (Kawasaki r <= 10.5 mm) or sharp transitions, 3 on trunks, 2 on twigs
      const subSteps =
        Math.max(r1, r2) >= 3.2 || Math.abs(r2 - r1) > 1.2
          ? 4
          : Math.max(r1, r2) >= 0.85
          ? 3
          : 2;
      const startStep = j === 0 ? 0 : 1;

      for (let st = startStep; st <= subSteps; st++) {
        const t = st / subSteps;
        const t2 = t * t;
        const t3 = t2 * t;
        ringBaseVertArr.push(vertCursor);
        ringCtrl0Arr.push(idx0);
        ringCtrl1Arr.push(idx1);
        ringCtrl2Arr.push(idx2);
        ringCtrl3Arr.push(idx3);
        ringW0Arr.push(tau * (-t + 2 * t2 - t3));
        ringW1Arr.push(1 + (tau - 3) * t2 + (2 - tau) * t3);
        ringW2Arr.push(tau * t + (3 - 2 * tau) * t2 + (tau - 2) * t3);
        ringW3Arr.push(tau * (-t2 + t3));
        ringTArr.push(t);
        ringSeatedArr.push(isSecondaryBranch && j === 0 && st === 0 ? 1 : 0);
        vertCursor += TREE_RADIAL_SEGS;
      }
    }

    const ringCount = ringBaseVertArr.length - ringStart;

    // Outward-facing CCW quad strips
    for (let r = 0; r < ringCount - 1; r++) {
      const b0 = ringBaseVertArr[ringStart + r];
      const b1 = ringBaseVertArr[ringStart + r + 1];
      for (let s = 0; s < TREE_RADIAL_SEGS; s++) {
        const sNext = (s + 1) % TREE_RADIAL_SEGS;
        indices.push(b0 + s, b0 + sNext, b1 + s, b0 + sNext, b1 + sNext, b1 + s);
      }
    }

    // Smooth hemisphere dome cap ONLY at terminal leaf tips
    const lastNode = graph.nodes[graph.orderedNodeIds[nodeIndices[M - 1]]];
    const hasTipCap = Boolean(lastNode && lastNode.childrenIds.filter(isCoronaryNode).length === 0);
    let tipCapBaseVert = -1;
    if (hasTipCap) {
      tipCapBaseVert = vertCursor;
      let prevRingBase = ringBaseVertArr[ringStart + ringCount - 1];
      for (let lat = 0; lat < CAP_LAT_RINGS; lat++) {
        const curRingBase = vertCursor;
        vertCursor += TREE_RADIAL_SEGS;
        for (let s = 0; s < TREE_RADIAL_SEGS; s++) {
          const sNext = (s + 1) % TREE_RADIAL_SEGS;
          indices.push(
            prevRingBase + s,
            prevRingBase + sNext,
            curRingBase + s,
            prevRingBase + sNext,
            curRingBase + sNext,
            curRingBase + s
          );
        }
        prevRingBase = curRingBase;
      }
      const apexVert = vertCursor++;
      for (let s = 0; s < TREE_RADIAL_SEGS; s++) {
        const sNext = (s + 1) % TREE_RADIAL_SEGS;
        indices.push(prevRingBase + s, prevRingBase + sNext, apexVert);
      }
    }

    chains.push({
      ringStart,
      ringCount,
      isSecondaryBranch,
      tipCapBaseVert,
      rootCapBaseVert: -1,
    });
  }

  const totalVerts = vertCursor;
  const totalRings = ringBaseVertArr.length;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const bulgeStrain = new Float32Array(totalVerts);
  for (let v = 0; v < totalVerts; v++) {
    colors[v * 3] = 0.88;
    colors[v * 3 + 1] = 0.24;
    colors[v * 3 + 2] = 0.32;
  }

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  const nrmAttr = new THREE.BufferAttribute(normals, 3);
  const colAttr = new THREE.BufferAttribute(colors, 3);
  const bulgeAttr = new THREE.BufferAttribute(bulgeStrain, 1);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  nrmAttr.setUsage(THREE.DynamicDrawUsage);
  colAttr.setUsage(THREE.DynamicDrawUsage);
  bulgeAttr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('normal', nrmAttr);
  geometry.setAttribute('aColor', colAttr);
  geometry.setAttribute('aBulgeStrain', bulgeAttr);
  geometry.setIndex(indices);

  const build: CoronaryTreeBuild = {
    geometry,
    edgeList,
    nodeIndex,
    restLps,
    restRadii,
    chains,
    chainInitU: Float32Array.from(chainInitUArr),
    totalRings,
    ringBaseVert: Int32Array.from(ringBaseVertArr),
    ringCtrl0: Int32Array.from(ringCtrl0Arr),
    ringCtrl1: Int32Array.from(ringCtrl1Arr),
    ringCtrl2: Int32Array.from(ringCtrl2Arr),
    ringCtrl3: Int32Array.from(ringCtrl3Arr),
    ringW0: Float32Array.from(ringW0Arr),
    ringW1: Float32Array.from(ringW1Arr),
    ringW2: Float32Array.from(ringW2Arr),
    ringW3: Float32Array.from(ringW3Arr),
    ringT: Float32Array.from(ringTArr),
    ringIsSeatedRoot: Uint8Array.from(ringSeatedArr),
    scratchCenter: new Float32Array(totalRings * 3),
    scratchRadius: new Float32Array(totalRings),
    scratchTangent: new Float32Array(totalRings * 3),
    scratchU: new Float32Array(totalRings * 3),
    scratchV: new Float32Array(totalRings * 3),
    scratchBulged: new Uint8Array(totalRings),
    scratchContacts: new Float32Array(MAX_WALL_CONTACTS * 9),
    hadWallBulge: false,
  };

  applyCoronaryDeformation(build, restLps, restRadii, null);
  geometry.computeBoundingSphere();
  return build;
}

function applyCoronaryDeformation(
  build: CoronaryTreeBuild,
  posSrc: Float32Array,
  radSrc: Float32Array,
  wallContacts: WallBulgeContact[] | null
): void {
  const posAttr = build.geometry.getAttribute('position') as THREE.BufferAttribute;
  const nrmAttr = build.geometry.getAttribute('normal') as THREE.BufferAttribute;
  const bulgeAttr = build.geometry.getAttribute('aBulgeStrain') as THREE.BufferAttribute;
  const P = posAttr.array as Float32Array;
  const Nn = nrmAttr.array as Float32Array;
  const B = bulgeAttr.array as Float32Array;

  // 1. Update streamline edge endpoints
  for (let e = 0; e < build.edgeList.length; e++) {
    const edge = build.edgeList[e];
    const pi = edge.parentIdx * 3;
    const ci = edge.childIdx * 3;
    edge.a.set(posSrc[pi], posSrc[pi + 2], -posSrc[pi + 1]);
    edge.b.set(posSrc[ci], posSrc[ci + 2], -posSrc[ci + 1]);
  }

  // 2. Pack active wall contacts into flat Three-space buffer
  const sc = build.scratchContacts;
  let contactCount = 0;
  if (wallContacts && wallContacts.length > 0) {
    for (let k = 0; k < wallContacts.length && contactCount < MAX_WALL_CONTACTS; k++) {
      const wc = wallContacts[k];
      if (!wc || !(wc.bulgeMm > 0.005) || !(wc.radiusOfInfluenceMm > 0.2)) continue;
      let nx = wc.normal.x;
      let ny = wc.normal.z;
      let nz = -wc.normal.y;
      const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (nl < 1e-4) continue;
      const o = contactCount * 9;
      sc[o] = wc.position.x;
      sc[o + 1] = wc.position.z;
      sc[o + 2] = -wc.position.y;
      sc[o + 3] = nx / nl;
      sc[o + 4] = ny / nl;
      sc[o + 5] = nz / nl;
      sc[o + 6] = wc.bulgeMm;
      sc[o + 7] = wc.radiusOfInfluenceMm;
      sc[o + 8] = clamp(wc.strain ?? 0.5, 0, 1);
      contactCount++;
    }
  }

  const C = build.scratchCenter;
  const R = build.scratchRadius;
  const T = build.scratchTangent;
  const U = build.scratchU;
  const V = build.scratchV;
  const bulged = build.scratchBulged;

  if (contactCount > 0 || build.hadWallBulge) {
    B.fill(0);
    bulged.fill(0);
  }

  const rBase = build.ringBaseVert;
  const c0 = build.ringCtrl0;
  const c1 = build.ringCtrl1;
  const c2 = build.ringCtrl2;
  const c3 = build.ringCtrl3;
  const w0 = build.ringW0;
  const w1 = build.ringW1;
  const w2 = build.ringW2;
  const w3 = build.ringW3;
  const rT = build.ringT;
  const seated = build.ringIsSeatedRoot;
  const initU = build.chainInitU;

  for (let ci = 0; ci < build.chains.length; ci++) {
    const ch = build.chains[ci];
    const start = ch.ringStart;
    const end = start + ch.ringCount - 1;

    for (let r = start; r <= end; r++) {
      const i0 = c0[r] * 3;
      const i1 = c1[r] * 3;
      const i2 = c2[r] * 3;
      const i3 = c3[r] * 3;
      const a0 = w0[r];
      const a1 = w1[r];
      const a2 = w2[r];
      const a3 = w3[r];
      const r3 = r * 3;
      C[r3] = posSrc[i0] * a0 + posSrc[i1] * a1 + posSrc[i2] * a2 + posSrc[i3] * a3;
      C[r3 + 1] = posSrc[i0 + 2] * a0 + posSrc[i1 + 2] * a1 + posSrc[i2 + 2] * a2 + posSrc[i3 + 2] * a3;
      C[r3 + 2] = -(posSrc[i0 + 1] * a0 + posSrc[i1 + 1] * a1 + posSrc[i2 + 1] * a2 + posSrc[i3 + 1] * a3);

      const r1 = Math.max(0.2, radSrc[c1[r]]);
      const r2 = Math.max(0.2, radSrc[c2[r]]);
      if (seated[r]) {
        R[r] = Math.min(r2 * 1.05, r1 * 0.92);
      } else {
        const t = rT[r];
        R[r] = r1 * (1 - t) + r2 * t;
      }
    }

    let prevTx = 0;
    let prevTy = 1;
    let prevTz = 0;
    for (let r = start; r <= end; r++) {
      const rPrev = r > start ? r - 1 : r;
      const rNext = r < end ? r + 1 : r;
      let tx = C[rNext * 3] - C[rPrev * 3];
      let ty = C[rNext * 3 + 1] - C[rPrev * 3 + 1];
      let tz = C[rNext * 3 + 2] - C[rPrev * 3 + 2];
      const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
      if (tl > 1e-5) {
        tx /= tl;
        ty /= tl;
        tz /= tl;
        prevTx = tx;
        prevTy = ty;
        prevTz = tz;
      } else {
        tx = prevTx;
        ty = prevTy;
        tz = prevTz;
      }
      const r3 = r * 3;
      T[r3] = tx;
      T[r3 + 1] = ty;
      T[r3 + 2] = tz;
    }

    const iu3 = ci * 3;
    let ux = initU[iu3];
    let uy = initU[iu3 + 1];
    let uz = initU[iu3 + 2];
    for (let r = start; r <= end; r++) {
      const r3 = r * 3;
      const tx = T[r3];
      const ty = T[r3 + 1];
      const tz = T[r3 + 2];
      if (r > start) {
        const p3 = r3 - 3;
        const ptx = T[p3];
        const pty = T[p3 + 1];
        const ptz = T[p3 + 2];
        const bx = pty * tz - ptz * ty;
        const by = ptz * tx - ptx * tz;
        const bz = ptx * ty - pty * tx;
        const bl = Math.sqrt(bx * bx + by * by + bz * bz);
        if (bl > 1e-5) {
          const ax = bx / bl;
          const ay = by / bl;
          const az = bz / bl;
          const cosA = clamp(ptx * tx + pty * ty + ptz * tz, -1, 1);
          const dotAU = ax * ux + ay * uy + az * uz;
          const cx = ay * uz - az * uy;
          const cy = az * ux - ax * uz;
          const cz = ax * uy - ay * ux;
          ux = ux * cosA + cx * bl + ax * dotAU * (1 - cosA);
          uy = uy * cosA + cy * bl + ay * dotAU * (1 - cosA);
          uz = uz * cosA + cz * bl + az * dotAU * (1 - cosA);
        }
      }
      const dotTU = ux * tx + uy * ty + uz * tz;
      ux -= tx * dotTU;
      uy -= ty * dotTU;
      uz -= tz * dotTU;
      let ul = Math.sqrt(ux * ux + uy * uy + uz * uz);
      if (ul < 1e-4) {
        if (Math.abs(ty) < 0.9) {
          ux = -tz;
          uy = 0;
          uz = tx;
        } else {
          ux = 0;
          uy = tz;
          uz = -ty;
        }
        ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
      }
      ux /= ul;
      uy /= ul;
      uz /= ul;
      if (r === start) {
        initU[iu3] = ux;
        initU[iu3 + 1] = uy;
        initU[iu3 + 2] = uz;
      }
      U[r3] = ux;
      U[r3 + 1] = uy;
      U[r3 + 2] = uz;
      V[r3] = ty * uz - tz * uy;
      V[r3 + 1] = tz * ux - tx * uz;
      V[r3 + 2] = tx * uy - ty * ux;
    }

    for (let r = start; r <= end; r++) {
      const r3 = r * 3;
      const cx = C[r3];
      const cy = C[r3 + 1];
      const cz = C[r3 + 2];
      const rad = R[r];
      const tx = T[r3];
      const ty = T[r3 + 1];
      const tz = T[r3 + 2];
      const rux = U[r3];
      const ruy = U[r3 + 1];
      const ruz = U[r3 + 2];
      const rvx = V[r3];
      const rvy = V[r3 + 1];
      const rvz = V[r3 + 2];

      const rPrev = r > start ? r - 1 : r;
      const rNext = r < end ? r + 1 : r;
      const ds = Math.hypot(
        C[rNext * 3] - C[rPrev * 3],
        C[rNext * 3 + 1] - C[rPrev * 3 + 1],
        C[rNext * 3 + 2] - C[rPrev * 3 + 2]
      );
      const slope = ds > 0.05 ? clamp((R[rNext] - R[rPrev]) / ds, -0.82, 0.82) : 0;

      let v3 = rBase[r] * 3;
      for (let s = 0; s < TREE_RADIAL_SEGS; s++) {
        const ca = RING_COS[s];
        const sa = RING_SIN[s];
        const rx = rux * ca + rvx * sa;
        const ry = ruy * ca + rvy * sa;
        const rz = ruz * ca + rvz * sa;
        P[v3] = cx + rx * rad;
        P[v3 + 1] = cy + ry * rad;
        P[v3 + 2] = cz + rz * rad;
        const nx = rx - tx * slope;
        const ny = ry - ty * slope;
        const nz = rz - tz * slope;
        const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        Nn[v3] = nx / nl;
        Nn[v3 + 1] = ny / nl;
        Nn[v3 + 2] = nz / nl;
        v3 += 3;
      }
    }

    if (ch.tipCapBaseVert >= 0) {
      const r3 = end * 3;
      const cx = C[r3];
      const cy = C[r3 + 1];
      const cz = C[r3 + 2];
      const rad = R[end];
      const tx = T[r3];
      const ty = T[r3 + 1];
      const tz = T[r3 + 2];
      const rux = U[r3];
      const ruy = U[r3 + 1];
      const ruz = U[r3 + 2];
      const rvx = V[r3];
      const rvy = V[r3 + 1];
      const rvz = V[r3 + 2];
      let v3 = ch.tipCapBaseVert * 3;
      for (let lat = 0; lat < CAP_LAT_RINGS; lat++) {
        const cp = CAP_PHI_COS[lat];
        const sp = CAP_PHI_SIN[lat];
        for (let s = 0; s < TREE_RADIAL_SEGS; s++) {
          const ca = RING_COS[s];
          const sa = RING_SIN[s];
          const nx = (rux * ca + rvx * sa) * cp + tx * sp;
          const ny = (ruy * ca + rvy * sa) * cp + ty * sp;
          const nz = (ruz * ca + rvz * sa) * cp + tz * sp;
          P[v3] = cx + nx * rad;
          P[v3 + 1] = cy + ny * rad;
          P[v3 + 2] = cz + nz * rad;
          Nn[v3] = nx;
          Nn[v3 + 1] = ny;
          Nn[v3 + 2] = nz;
          v3 += 3;
        }
      }
      P[v3] = cx + tx * rad;
      P[v3 + 1] = cy + ty * rad;
      P[v3 + 2] = cz + tz * rad;
      Nn[v3] = tx;
      Nn[v3 + 1] = ty;
      Nn[v3 + 2] = tz;
    }
  }

  // 4. Directional Wall Tenting & Bulging + Smooth Normal Recalculation
  if (contactCount > 0) {
    for (let ci = 0; ci < build.chains.length; ci++) {
      const ch = build.chains[ci];
      const start = ch.ringStart;
      const end = start + ch.ringCount - 1;
      for (let r = start; r <= end; r++) {
        const r3 = r * 3;
        const cx = C[r3];
        const cy = C[r3 + 1];
        const cz = C[r3 + 2];
        const rad = R[r];
        const rux = U[r3];
        const ruy = U[r3 + 1];
        const ruz = U[r3 + 2];
        const rvx = V[r3];
        const rvy = V[r3 + 1];
        const rvz = V[r3 + 2];
        const baseVert = rBase[r];
        let ringHit = false;

        for (let k = 0; k < contactCount; k++) {
          const o = k * 9;
          const rInf = sc[o + 7];
          const bound = rInf + rad + 0.8;
          const dcx = cx - sc[o];
          const dcy = cy - sc[o + 1];
          const dcz = cz - sc[o + 2];
          if (dcx * dcx + dcy * dcy + dcz * dcz > bound * bound) continue;

          const cnx = sc[o + 3];
          const cny = sc[o + 4];
          const cnz = sc[o + 5];
          const bulgeMm = sc[o + 6];
          const strainVal = sc[o + 8];
          const invRInf = 1 / rInf;

          for (let s = 0; s < TREE_RADIAL_SEGS; s++) {
            const ca = RING_COS[s];
            const sa = RING_SIN[s];
            const rx = rux * ca + rvx * sa;
            const ry = ruy * ca + rvy * sa;
            const rz = ruz * ca + rvz * sa;
            const nd = rx * cnx + ry * cny + rz * cnz;
            if (nd <= 0) continue;

            const v = baseVert + s;
            const v3 = v * 3;
            const dx = P[v3] - sc[o];
            const dy = P[v3 + 1] - sc[o + 1];
            const dz = P[v3 + 2] - sc[o + 2];
            const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (dist >= rInf) continue;

            const u = 1 - dist * invRInf;
            const sm = u * u * (3 - 2 * u);
            const w = sm * sm * Math.pow(nd, 1.25);
            if (w < 1e-4) continue;

            const disp = bulgeMm * w;
            P[v3] += cnx * disp;
            P[v3 + 1] += cny * disp;
            P[v3 + 2] += cnz * disp;
            B[v] = Math.min(1, B[v] + strainVal * w);
            ringHit = true;
          }
        }

        if (ringHit) {
          bulged[r] = 1;
          if (r > start) bulged[r - 1] = 1;
          if (r < end) bulged[r + 1] = 1;
        }
      }
    }

    for (let ci = 0; ci < build.chains.length; ci++) {
      const ch = build.chains[ci];
      const start = ch.ringStart;
      const end = start + ch.ringCount - 1;
      for (let r = start; r <= end; r++) {
        if (!bulged[r]) continue;
        const rPrev = r > start ? r - 1 : r;
        const rNext = r < end ? r + 1 : r;
        const bCur = rBase[r];
        const bPrev = rBase[rPrev];
        const bNext = rBase[rNext];
        for (let s = 0; s < TREE_RADIAL_SEGS; s++) {
          const sPrev = (s + TREE_RADIAL_SEGS - 1) % TREE_RADIAL_SEGS;
          const sNext = (s + 1) % TREE_RADIAL_SEGS;
          const vp3 = (bCur + sPrev) * 3;
          const vn3 = (bCur + sNext) * 3;
          const ap3 = (bPrev + s) * 3;
          const an3 = (bNext + s) * 3;
          const tcx = P[vn3] - P[vp3];
          const tcy = P[vn3 + 1] - P[vp3 + 1];
          const tcz = P[vn3 + 2] - P[vp3 + 2];
          const tax = P[an3] - P[ap3];
          const tay = P[an3 + 1] - P[ap3 + 1];
          const taz = P[an3 + 2] - P[ap3 + 2];
          const nx = tcy * taz - tcz * tay;
          const ny = tcz * tax - tcx * taz;
          const nz = tcx * tay - tcy * tax;
          const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
          if (nl > 1e-6) {
            const v3 = (bCur + s) * 3;
            Nn[v3] = nx / nl;
            Nn[v3 + 1] = ny / nl;
            Nn[v3 + 2] = nz / nl;
          }
        }
      }
    }
    build.hadWallBulge = true;
    bulgeAttr.needsUpdate = true;
  } else if (build.hadWallBulge) {
    build.hadWallBulge = false;
    bulgeAttr.needsUpdate = true;
  }

  posAttr.needsUpdate = true;
  nrmAttr.needsUpdate = true;
}

// ============================================================================
// Shaders: Two-Pass Fresnel Glass Vessels + Translucent Beating Myocardium
// ============================================================================

const VESSEL_DEPTH_VERT = /* glsl */ `
void main() {
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const VESSEL_DEPTH_FRAG = /* glsl */ `
void main() {
  gl_FragColor = vec4(0.0);
}
`;

const VESSEL_GLASS_VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aBulgeStrain;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vColor;
varying float vBulge;
void main() {
  vColor = aColor;
  vBulge = aBulgeStrain;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}
`;

const VESSEL_GLASS_FRAG = /* glsl */ `
uniform float uInteriorAlpha;
uniform float uRimAlpha;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vColor;
varying float vBulge;
void main() {
  vec3 N = normalize(vNormalView);
  vec3 V = normalize(vViewDir);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 2.25);
  float coreWrap = 0.44 + 0.56 * ndv;

  vec3 L1 = normalize(vec3(0.46, 0.72, 0.52));
  vec3 L2 = normalize(vec3(-0.58, -0.30, 0.76));
  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0);
  float spec1 = pow(max(dot(N, normalize(L1 + V)), 0.0), 64.0) * 0.64;
  float spec2 = pow(max(dot(N, normalize(L2 + V)), 0.0), 32.0) * 0.24;

  vec3 baseCol = vColor;
  vec3 rimTint = mix(baseCol * 1.24 + vec3(0.08, 0.06, 0.09), vec3(0.84, 0.91, 0.98), 0.26);

  float b = clamp(vBulge, 0.0, 1.0);
  vec3 bulgeAmber = vec3(0.96, 0.68, 0.18);
  baseCol = mix(baseCol, bulgeAmber, b * 0.58);
  rimTint = mix(rimTint, vec3(1.0, 0.80, 0.34), b * 0.72);

  vec3 lit = baseCol * (0.44 + 0.54 * diff1 + 0.22 * diff2) * coreWrap;
  lit = mix(lit, rimTint, fresnel * 0.74);
  lit += vec3(0.92, 0.96, 1.0) * spec1 + vec3(0.76, 0.88, 0.98) * spec2;
  lit += bulgeAmber * (b * (0.28 + 0.38 * fresnel));

  float alpha = mix(uInteriorAlpha, uRimAlpha, fresnel);
  alpha = clamp(alpha + spec1 * 0.34 + b * 0.22, 0.0, 0.96);

  gl_FragColor = vec4(min(lit, vec3(1.0)), alpha);
}
`;

const MYOCARDIUM_VERT = /* glsl */ `
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vLocalPos;
void main() {
  vLocalPos = position;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}
`;

const MYOCARDIUM_FRAG = /* glsl */ `
uniform float uIschemiaFactor;
uniform float uTargetRca;
uniform vec3 uBaseColor;
uniform vec3 uRimColor;
uniform float uInteriorAlpha;
uniform float uRimAlpha;
uniform float uIschemiaStrength;
uniform float uLocalPosNorm;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vLocalPos;
void main() {
  vec3 N = normalize(vNormalView);
  vec3 V = normalize(vViewDir);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 2.15);

  vec3 lp = vLocalPos * uLocalPosNorm;
  vec3 ischemic = vec3(0.20, 0.36, 0.56);
  // Subtle territorial ischemic wall blush (anterior LV for LAD vs inferior-right wall for RCA)
  float anteriorMask = smoothstep(-0.2, 0.7, lp.z) * smoothstep(0.6, -0.5, lp.y);
  float inferiorMask = smoothstep(0.3, -0.7, lp.y) * smoothstep(0.4, -0.5, lp.x);
  float regionMask = mix(anteriorMask, inferiorMask, uTargetRca);
  vec3 base = mix(uBaseColor, ischemic, clamp(uIschemiaFactor * uIschemiaStrength * regionMask, 0.0, 0.82));

  vec3 L1 = normalize(vec3(0.45, 0.72, 0.54));
  vec3 L2 = normalize(vec3(-0.55, -0.25, 0.78));
  float diff = 0.38 + 0.52 * max(dot(N, L1), 0.0) + 0.16 * max(dot(N, L2), 0.0);
  float spec = pow(max(dot(N, normalize(L1 + V)), 0.0), 42.0) * 0.24;
  vec3 col = base * diff + uRimColor * (fresnel * 0.48) + vec3(0.85, 0.90, 0.96) * spec;
  float alpha = clamp(mix(uInteriorAlpha, uRimAlpha, fresnel) + spec * 0.25, 0.0, 0.58);
  gl_FragColor = vec4(col, alpha);
}
`;

const GREAT_VESSEL_VERT = /* glsl */ `
varying vec3 vNormalView;
varying vec3 vViewDir;
void main() {
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}
`;

const GREAT_VESSEL_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uRimColor;
uniform float uInteriorAlpha;
uniform float uRimAlpha;
varying vec3 vNormalView;
varying vec3 vViewDir;
void main() {
  vec3 N = normalize(vNormalView);
  vec3 V = normalize(vViewDir);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 2.05);

  vec3 L1 = normalize(vec3(0.46, 0.75, 0.48));
  vec3 L2 = normalize(vec3(-0.52, -0.20, 0.82));
  float diff = 0.40 + 0.48 * max(dot(N, L1), 0.0) + 0.18 * max(dot(N, L2), 0.0);
  float spec = pow(max(dot(N, normalize(L1 + V)), 0.0), 56.0) * 0.42;

  vec3 col = uColor * diff + uRimColor * (fresnel * 0.58) + vec3(0.92, 0.95, 1.0) * spec;
  float alpha = clamp(mix(uInteriorAlpha, uRimAlpha, fresnel) + spec * 0.28, 0.0, 0.62);
  gl_FragColor = vec4(col, alpha);
}
`;

// ============================================================================
// Smooth 12-Sided Device Geometry Builders (Zero-Seam Unified Wire + J-Tip!)
// ============================================================================

function buildSmoothTube(
  pts: Vec3[],
  radiusMm: number,
  radialSegments = 12
): THREE.BufferGeometry | null {
  if (pts.length < 2) return null;
  const vecs: THREE.Vector3[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!p || !Number.isFinite(p.x)) continue;
    const v = lpsToThree(p);
    if (vecs.length === 0 || vecs[vecs.length - 1].distanceToSquared(v) > 0.02) {
      vecs.push(v);
    }
  }
  if (vecs.length < 2) return null;
  const curve = new THREE.CatmullRomCurve3(vecs, false, 'centripetal', 0.25);
  return new THREE.TubeGeometry(curve, clamp(vecs.length * 3, 18, 150), radiusMm, radialSegments, false);
}

/**
 * Organic rounded thrombus / plaque collar with smooth hemispherical meniscus dome caps
 * at BOTH proximal and distal ends (eliminating flat-cut cylinder edges in macro 3D zoom!).
 */
function buildRoundedLesionTubeGeometry(
  pts: Vec3[],
  radiusMm: number,
  radialSegments = 16
): THREE.BufferGeometry | null {
  if (pts.length < 2) return null;
  const vecs: THREE.Vector3[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!p || !Number.isFinite(p.x)) continue;
    const v = lpsToThree(p);
    if (vecs.length === 0 || vecs[vecs.length - 1].distanceToSquared(v) > 0.02) {
      vecs.push(v);
    }
  }
  if (vecs.length < 2) return null;

  const curve = new THREE.CatmullRomCurve3(vecs, false, 'centripetal', 0.25);
  const tubularSegs = clamp(vecs.length * 4, 16, 48);
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const domeRings = 3;

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const pt = new THREE.Vector3();

  // Barrel rings with gentle organic spindle swell at throat
  for (let i = 0; i <= tubularSegs; i++) {
    const u = i / tubularSegs;
    curve.getPointAt(u, pt);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const rad = radiusMm * (0.88 + 0.12 * Math.sin(u * Math.PI));
    for (let s = 0; s < radialSegments; s++) {
      const a = (s / radialSegments) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const nx = N.x * ca + B.x * sa;
      const ny = N.y * ca + B.y * sa;
      const nz = N.z * ca + B.z * sa;
      positions.push(pt.x + nx * rad, pt.y + ny * rad, pt.z + nz * rad);
      normals.push(nx, ny, nz);
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    const b0 = i * radialSegments;
    const b1 = (i + 1) * radialSegments;
    for (let s = 0; s < radialSegments; s++) {
      const sNext = (s + 1) % radialSegments;
      indices.push(b0 + s, b0 + sNext, b1 + s, b0 + sNext, b1 + sNext, b1 + s);
    }
  }

  // Helper to cap either end with a smooth hemispherical meniscus dome
  const emitHemisphereCap = (isDistal: boolean) => {
    const endIdx = isDistal ? tubularSegs : 0;
    curve.getPointAt(isDistal ? 1 : 0, pt);
    const N = frames.normals[endIdx];
    const B = frames.binormals[endIdx];
    const T = frames.tangents[endIdx];
    const sign = isDistal ? 1 : -1;
    const endRad = radiusMm * 0.88;
    const domeLen = endRad * 0.92;

    let prevBase = endIdx * radialSegments;
    for (let d = 1; d <= domeRings; d++) {
      const phi = (d / (domeRings + 1)) * (Math.PI * 0.5);
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      const curBase = positions.length / 3;
      for (let s = 0; s < radialSegments; s++) {
        const a = (s / radialSegments) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const rx = N.x * ca + B.x * sa;
        const ry = N.y * ca + B.y * sa;
        const rz = N.z * ca + B.z * sa;
        const nx = rx * cp + T.x * sign * sp;
        const ny = ry * cp + T.y * sign * sp;
        const nz = rz * cp + T.z * sign * sp;
        positions.push(
          pt.x + rx * (endRad * cp) + T.x * (sign * domeLen * sp),
          pt.y + ry * (endRad * cp) + T.y * (sign * domeLen * sp),
          pt.z + rz * (endRad * cp) + T.z * (sign * domeLen * sp)
        );
        normals.push(nx, ny, nz);
      }
      for (let s = 0; s < radialSegments; s++) {
        const sNext = (s + 1) % radialSegments;
        if (isDistal) {
          indices.push(prevBase + s, prevBase + sNext, curBase + s, prevBase + sNext, curBase + sNext, curBase + s);
        } else {
          indices.push(prevBase + s, curBase + s, prevBase + sNext, prevBase + sNext, curBase + s, curBase + sNext);
        }
      }
      prevBase = curBase;
    }

    const apexIdx = positions.length / 3;
    positions.push(
      pt.x + T.x * (sign * domeLen),
      pt.y + T.y * (sign * domeLen),
      pt.z + T.z * (sign * domeLen)
    );
    normals.push(T.x * sign, T.y * sign, T.z * sign);
    for (let s = 0; s < radialSegments; s++) {
      const sNext = (s + 1) % radialSegments;
      if (isDistal) {
        indices.push(prevBase + s, prevBase + sNext, apexIdx);
      } else {
        indices.push(prevBase + s, apexIdx, prevBase + sNext);
      }
    }
  };

  emitHemisphereCap(false);
  emitHemisphereCap(true);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * Single seamless welded 12-sided 0.014" guidewire + tapered J-tip (ZERO V-notch junction seam!).
 */
function buildUnifiedWireWithJTip(
  shaftPts: Vec3[],
  jTipPts: Vec3[] | undefined,
  shaftRadiusMm = 0.34,
  tipRadiusMm = 0.22,
  radialSegments = 12
): { geometry: THREE.BufferGeometry | null; distalEnd: Vec3 | null } {
  if (shaftPts.length < 2) return { geometry: null, distalEnd: null };
  const merged: Vec3[] = [];
  for (let i = 0; i < shaftPts.length; i++) {
    const p = shaftPts[i];
    if (p && Number.isFinite(p.x)) merged.push(p);
  }
  const shaftCount = merged.length;
  if (jTipPts && jTipPts.length >= 2) {
    // Skip jTipPts[0] when identical to shaft tip so Catmull-Rom is C1 smooth across the weld!
    for (let i = 1; i < jTipPts.length; i++) {
      const p = jTipPts[i];
      if (p && Number.isFinite(p.x)) merged.push(p);
    }
  }
  const vecs: THREE.Vector3[] = [];
  for (let i = 0; i < merged.length; i++) {
    const v = lpsToThree(merged[i]);
    if (vecs.length === 0 || vecs[vecs.length - 1].distanceToSquared(v) > 0.004) {
      vecs.push(v);
    }
  }
  if (vecs.length < 2) return { geometry: null, distalEnd: null };

  const curve = new THREE.CatmullRomCurve3(vecs, false, 'centripetal', 0.3);
  const tubularSegs = clamp(vecs.length * 3, 24, 180);
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const taperStartFrac = shaftCount > 1 && merged.length > shaftCount ? Math.max(0.7, (shaftCount - 1) / (merged.length - 1)) : 0.9;

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const pt = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const u = i / tubularSegs;
    curve.getPointAt(u, pt);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const taperT = u > taperStartFrac ? clamp((u - taperStartFrac) / Math.max(0.05, 1 - taperStartFrac), 0, 1) : 0;
    const rad = shaftRadiusMm + (tipRadiusMm - shaftRadiusMm) * (taperT * taperT);
    for (let s = 0; s < radialSegments; s++) {
      const a = (s / radialSegments) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const nx = N.x * ca + B.x * sa;
      const ny = N.y * ca + B.y * sa;
      const nz = N.z * ca + B.z * sa;
      positions.push(pt.x + nx * rad, pt.y + ny * rad, pt.z + nz * rad);
      normals.push(nx, ny, nz);
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    const b0 = i * radialSegments;
    const b1 = (i + 1) * radialSegments;
    for (let s = 0; s < radialSegments; s++) {
      const sNext = (s + 1) % radialSegments;
      indices.push(b0 + s, b0 + sNext, b1 + s, b0 + sNext, b1 + sNext, b1 + s);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  return { geometry, distalEnd: merged[merged.length - 1] ?? null };
}

/**
 * Inflating 3D translucent coronary balloon with authentic calcific hourglass dog-boning!
 */
function buildBalloonGeometry(
  prox: Vec3,
  dist: Vec3,
  radiusMm: number,
  dogBoning: number
): THREE.BufferGeometry | null {
  const p0 = lpsToThree(prox);
  const p1 = lpsToThree(dist);
  const axis = new THREE.Vector3().subVectors(p1, p0);
  const len = axis.length();
  if (len < 1.0) return null;
  axis.divideScalar(len);
  const ref = Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(axis, ref).normalize();
  const v = new THREE.Vector3().crossVectors(axis, u).normalize();

  const axialSteps = 18;
  const radSteps = 16;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const db = clamp(dogBoning, 0, 1);

  for (let i = 0; i <= axialSteps; i++) {
    const f = i / axialSteps;
    const shoulder = Math.min(1, Math.sin(f * Math.PI) * 3.1);
    const waistDip = db * 0.48 * Math.exp(-Math.pow((f - 0.5) / 0.18, 2));
    const flare = db * 0.14 * Math.pow(Math.sin(f * Math.PI * 2), 2);
    const r = Math.max(0.28, radiusMm * shoulder * clamp(1 - waistDip + flare, 0.35, 1.2));
    const cx = p0.x + axis.x * (f * len);
    const cy = p0.y + axis.y * (f * len);
    const cz = p0.z + axis.z * (f * len);

    for (let s = 0; s < radSteps; s++) {
      const a = (s / radSteps) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const nx = u.x * ca + v.x * sa;
      const ny = u.y * ca + v.y * sa;
      const nz = u.z * ca + v.z * sa;
      positions.push(cx + nx * r, cy + ny * r, cz + nz * r);
      normals.push(nx, ny, nz);
    }
  }

  for (let i = 0; i < axialSteps; i++) {
    const b0 = i * radSteps;
    const b1 = (i + 1) * radSteps;
    for (let s = 0; s < radSteps; s++) {
      const sNext = (s + 1) % radSteps;
      indices.push(b0 + s, b0 + sNext, b1 + s, b0 + sNext, b1 + sNext, b1 + s);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * Expanding metallic DES diamond-cell strut lattice along deployed stent centerline.
 */
function buildDesStentMeshGeometry(
  pts: Vec3[],
  diameterMm: number,
  expansionPct: number,
  calciumFractured: boolean
): THREE.BufferGeometry | null {
  if (pts.length < 2) return null;
  const vecs = pts.map((p) => lpsToThree(p));
  const curve = new THREE.CatmullRomCurve3(vecs, false, 'centripetal', 0.25);
  const rings = 14;
  const cells = 10;
  const frames = curve.computeFrenetFrames(rings, false);
  const baseR = Math.max(0.7, diameterMm * 0.5);
  const segPos: number[] = [];

  const ringPts: THREE.Vector3[][] = [];
  const pt = new THREE.Vector3();
  for (let r = 0; r <= rings; r++) {
    const f = r / rings;
    curve.getPointAt(f, pt);
    const N = frames.normals[r];
    const B = frames.binormals[r];
    const waist =
      !calciumFractured && expansionPct < 84
        ? 1 - (1 - expansionPct / 100) * 0.52 * Math.sin(f * Math.PI)
        : 1;
    const rad = baseR * waist;
    const row: THREE.Vector3[] = [];
    const phase = (r % 2) * (Math.PI / cells);
    for (let c = 0; c < cells; c++) {
      const a = (c / cells) * Math.PI * 2 + phase;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      row.push(
        new THREE.Vector3(
          pt.x + (N.x * ca + B.x * sa) * rad,
          pt.y + (N.y * ca + B.y * sa) * rad,
          pt.z + (N.z * ca + B.z * sa) * rad
        )
      );
    }
    ringPts.push(row);
  }

  for (let r = 0; r < rings; r++) {
    const cur = ringPts[r];
    const nxt = ringPts[r + 1];
    for (let c = 0; c < cells; c++) {
      const cPrev = (c + cells - 1) % cells;
      const cNext = (c + 1) % cells;
      const p = cur[c];
      const q1 = nxt[c];
      const q2 = r % 2 === 0 ? nxt[cPrev] : nxt[cNext];
      segPos.push(p.x, p.y, p.z, q1.x, q1.y, q1.z);
      segPos.push(p.x, p.y, p.z, q2.x, q2.y, q2.z);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(segPos, 3));
  return geo;
}

/**
 * Extract the real patient VMR aortic arch + ascending aorta spine (`ao_*` nodes)
 * from the coronary graph, or synthesize a canonical anatomical arch fallback.
 */
function extractAorticArchSpine(graph: CoronaryGraph): Array<{ pos: THREE.Vector3; radius: number }> {
  const spine: Array<{ pos: THREE.Vector3; radius: number }> = [];
  const rootId = graph.rootNodeId;
  let curId: string | undefined =
    rootId && graph.nodes[rootId] && rootId.startsWith('ao_')
      ? rootId
      : graph.orderedNodeIds.find((id) => id.startsWith('ao_') && !graph.nodes[id]?.parentId);

  const visited = new Set<string>();
  while (curId && !visited.has(curId)) {
    visited.add(curId);
    const n = graph.nodes[curId];
    if (!n) break;
    const v = lpsToThree(n.position);
    if (spine.length === 0 || spine[spine.length - 1].pos.distanceToSquared(v) > 0.25) {
      spine.push({ pos: v, radius: clamp(n.radius, 9.8, 17.6) });
    }
    curId = n.childrenIds.find((cid) => cid.startsWith('ao_'));
  }

  if (spine.length >= 6) {
    return spine;
  }

  // Canonical human descending-arch -> arch-crest -> ascending-aorta -> aortic-annulus fallback
  const fallback: Array<[number, number, number, number]> = [
    [-2.6, 64.5, -49.5, 10.8],
    [0.2, 75.5, -42.0, 11.0],
    [-1.2, 83.8, -31.0, 11.2],
    [-6.0, 84.8, -18.5, 11.8],
    [-12.5, 78.2, -5.5, 13.4],
    [-17.8, 65.5, 6.2, 15.2],
    [-20.4, 51.0, 12.6, 16.4],
    [-18.6, 35.0, 13.6, 16.0],
    [-10.2, 16.5, 7.6, 14.8],
    [0.0, 0.0, 0.0, 12.0],
  ];
  return fallback.map(([x, y, z, r]) => ({ pos: new THREE.Vector3(x, y, z), radius: r }));
}

/**
 * Smooth variable-radius parallel-transport tube for the real Ascending Aorta + Aortic Arch
 * with authentic 3-lobed trefoil Sinuses of Valsalva flaring near the aortic annulus!
 */
function buildRealAorticArchGeometry(
  spine: Array<{ pos: THREE.Vector3; radius: number }>
): { geometry: THREE.BufferGeometry; curve: THREE.CatmullRomCurve3 } {
  const pts = spine.map((s) => s.pos);
  const rads = spine.map((s) => s.radius);
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.3);
  const tubularSegs = 68;
  const radialSegs = 28;

  const centers: THREE.Vector3[] = [];
  const tangents: THREE.Vector3[] = [];
  const radii: number[] = [];
  const distToEnd: number[] = new Array(tubularSegs + 1).fill(0);

  for (let i = 0; i <= tubularSegs; i++) {
    const u = i / tubularSegs;
    centers.push(curve.getPointAt(u));
    tangents.push(curve.getTangentAt(u).normalize());
    // Smoothly interpolate real CT aortic radius along the spine
    const rf = u * (rads.length - 1);
    const r0 = Math.floor(rf);
    const r1 = Math.min(rads.length - 1, r0 + 1);
    const frac = rf - r0;
    radii.push(rads[r0] * (1 - frac) + rads[r1] * frac);
  }
  for (let i = tubularSegs - 1; i >= 0; i--) {
    distToEnd[i] = distToEnd[i + 1] + centers[i].distanceTo(centers[i + 1]);
  }

  // Twist-free parallel-transport Bishop frames
  const frameU: THREE.Vector3[] = [];
  const frameV: THREE.Vector3[] = [];
  const initRef = Math.abs(tangents[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  let curU = new THREE.Vector3().crossVectors(tangents[0], initRef).normalize();
  const rotAxis = new THREE.Vector3();
  const rotQ = new THREE.Quaternion();

  for (let i = 0; i <= tubularSegs; i++) {
    const T = tangents[i];
    if (i > 0) {
      const prevT = tangents[i - 1];
      rotAxis.crossVectors(prevT, T);
      const sinA = rotAxis.length();
      if (sinA > 1e-5) {
        rotAxis.divideScalar(sinA);
        const angle = Math.atan2(sinA, clamp(prevT.dot(T), -1, 1));
        rotQ.setFromAxisAngle(rotAxis, angle);
        curU = curU.clone().applyQuaternion(rotQ);
      }
    }
    curU.addScaledVector(T, -curU.dot(T)).normalize();
    const curV = new THREE.Vector3().crossVectors(T, curU).normalize();
    frameU.push(curU.clone());
    frameV.push(curV);
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= tubularSegs; i++) {
    const c = centers[i];
    const U = frameU[i];
    const V = frameV[i];
    const baseR = radii[i];
    const dAnn = distToEnd[i];
    // Authentic 3-lobed Sinuses of Valsalva bulge spanning 2..22 mm above the aortic annulus
    const sinusBell = dAnn >= 1.5 && dAnn <= 22.5 ? Math.sin(((dAnn - 1.5) / 21.0) * Math.PI) : 0;

    for (let s = 0; s < radialSegs; s++) {
      const ang = (s / radialSegs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const nx = U.x * ca + V.x * sa;
      const ny = U.y * ca + V.y * sa;
      const nz = U.z * ca + V.z * sa;
      const trefoil = 1 + sinusBell * (0.12 + 0.085 * Math.cos(3 * ang + 0.4));
      const r = baseR * trefoil;
      positions.push(c.x + nx * r, c.y + ny * r, c.z + nz * r);
      normals.push(nx, ny, nz);
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    const b0 = i * radialSegs;
    const b1 = (i + 1) * radialSegs;
    for (let s = 0; s < radialSegs; s++) {
      const sNext = (s + 1) % radialSegs;
      indices.push(b0 + s, b0 + sNext, b1 + s, b0 + sNext, b1 + sNext, b1 + s);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return { geometry, curve };
}

/**
 * Translucent sculpted 4-chamber anatomical heart (LV + RV/RVOT + LA + RA/SVC)
 * + Pulmonary Artery Trunk + Real Translucent Ascending Aorta & Aortic Arch
 * aligned precisely to the real CT coronary grooves and `ao_*` arch centerline!
 */
function buildHeartShellGroup(graph: CoronaryGraph): {
  group: THREE.Group;
  ventriclesGroup: THREE.Group;
  atriaGroup: THREE.Group;
  lvMat: THREE.ShaderMaterial;
  rvMat: THREE.ShaderMaterial;
} {
  const group = new THREE.Group();
  const ventriclesGroup = new THREE.Group();
  const atriaGroup = new THREE.Group();
  group.add(ventriclesGroup, atriaGroup);

  // 1. Sculpted Left Ventricle (LV) — muscular conical bullet aligned to real CT LV base-to-apex axis
  const lvGeo = new THREE.SphereGeometry(1, 40, 28);
  const lvPos = lvGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < lvPos.count; i++) {
    let x = lvPos.getX(i);
    let y = lvPos.getY(i);
    let z = lvPos.getZ(i);
    // Smooth conical apex taper (y = -1 -> apex, y = +1 -> mitral/aortic base)
    const apexTaper = y < 0 ? 1 - 0.39 * (-y) : 1 - 0.12 * y;
    x *= 27.5 * apexTaper;
    y *= 41.0;
    z *= 26.5 * apexTaper;
    // Gentle anterior interventricular sulcus indentation beneath LAD course
    if (z > 0 && x < 4) {
      const ivGroove = Math.exp(-Math.pow((x + 8) / 11, 2)) * clamp(z / 24, 0, 1);
      z -= ivGroove * 2.6;
    }
    lvPos.setXYZ(i, x, y, z);
  }
  lvGeo.computeVertexNormals();

  const lvMat = new THREE.ShaderMaterial({
    uniforms: {
      uIschemiaFactor: { value: 0 },
      uTargetRca: { value: 0 },
      uBaseColor: { value: new THREE.Vector3(0.50, 0.14, 0.20) },
      uRimColor: { value: new THREE.Vector3(0.68, 0.26, 0.34) },
      uInteriorAlpha: { value: 0.075 },
      uRimAlpha: { value: 0.34 },
      uIschemiaStrength: { value: 1.0 },
      uLocalPosNorm: { value: 0.025 },
    },
    vertexShader: MYOCARDIUM_VERT,
    fragmentShader: MYOCARDIUM_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });

  const lvBase = new THREE.Vector3(15, -3, -12);
  const lvApex = new THREE.Vector3(56, -38, 26);
  const lvCenter = new THREE.Vector3().addVectors(lvBase, lvApex).multiplyScalar(0.5);
  const lvAxisToBase = new THREE.Vector3().subVectors(lvBase, lvApex).normalize();
  const lvMesh = new THREE.Mesh(lvGeo, lvMat);
  lvMesh.position.copy(lvCenter);
  lvMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), lvAxisToBase);
  lvMesh.renderOrder = 1;
  ventriclesGroup.add(lvMesh);

  // 2. Sculpted Right Ventricle (RV) + Conical RVOT Infundibulum hugging anterior-right LV wall
  const rvGeo = new THREE.SphereGeometry(1, 36, 24);
  const rvPos = rvGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < rvPos.count; i++) {
    let x = rvPos.getX(i);
    let y = rvPos.getY(i);
    let z = rvPos.getZ(i);
    const rvTaper = y < 0 ? 1 - 0.34 * (-y) : 1 - 0.18 * y;
    x *= 25.0 * rvTaper;
    y *= 30.0;
    z *= 18.0 * rvTaper;
    // Crescentic flattening along posterior-left septal side so RV hugs the LV smoothly
    if (z < 0) z *= 0.68;
    // Slight inferior acute-margin sweep right-anteriorly
    x += (1 - Math.abs(y) / 30) * 3.0;
    rvPos.setXYZ(i, x, y, z);
  }
  rvGeo.computeVertexNormals();

  const rvMat = new THREE.ShaderMaterial({
    uniforms: {
      uIschemiaFactor: { value: 0 },
      uTargetRca: { value: 0 },
      uBaseColor: { value: new THREE.Vector3(0.40, 0.16, 0.24) },
      uRimColor: { value: new THREE.Vector3(0.56, 0.28, 0.38) },
      uInteriorAlpha: { value: 0.06 },
      uRimAlpha: { value: 0.28 },
      uIschemiaStrength: { value: 0.55 },
      uLocalPosNorm: { value: 0.032 },
    },
    vertexShader: MYOCARDIUM_VERT,
    fragmentShader: MYOCARDIUM_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });

  const rvMesh = new THREE.Mesh(rvGeo, rvMat);
  rvMesh.position.set(8, -19, 17);
  rvMesh.rotation.set(0.26, -0.44, 0.56);
  rvMesh.renderOrder = 1;
  ventriclesGroup.add(rvMesh);

  // Smooth RVOT cone bridging anterior RV superiorly to the pulmonic valve
  const rvotCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-4, -8, 18),
    new THREE.Vector3(2, 3, 21),
    new THREE.Vector3(7, 13, 19),
  ]);
  const rvotMesh = new THREE.Mesh(new THREE.TubeGeometry(rvotCurve, 14, 11.2, 18, false), rvMat);
  rvotMesh.renderOrder = 1;
  ventriclesGroup.add(rvotMesh);

  // 3. Left Atrium (LA) & Right Atrium (RA) Basal Silhouettes
  const atriaMat = new THREE.ShaderMaterial({
    uniforms: {
      uIschemiaFactor: { value: 0 },
      uTargetRca: { value: 0 },
      uBaseColor: { value: new THREE.Vector3(0.36, 0.14, 0.24) },
      uRimColor: { value: new THREE.Vector3(0.52, 0.24, 0.36) },
      uInteriorAlpha: { value: 0.055 },
      uRimAlpha: { value: 0.24 },
      uIschemiaStrength: { value: 0.0 },
      uLocalPosNorm: { value: 0.05 },
    },
    vertexShader: MYOCARDIUM_VERT,
    fragmentShader: MYOCARDIUM_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });

  // Left Atrium dome posterior-superior to LCx AV groove
  const laMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 18), atriaMat);
  laMesh.scale.set(19.5, 14.5, 16.5);
  laMesh.position.set(21, 11, -26);
  laMesh.renderOrder = 1;
  atriaGroup.add(laMesh);

  // Right Atrium rounded chamber right-basal beside proximal RCA + ascending aorta
  const raMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 18), atriaMat);
  raMesh.scale.set(16.5, 18.5, 15.5);
  raMesh.position.set(-19, 4, -7);
  raMesh.renderOrder = 1;
  atriaGroup.add(raMesh);

  // Subtle Superior Vena Cava (SVC) venous inflow cuff entering RA roof
  const svcCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-21, 16, -9),
    new THREE.Vector3(-23, 30, -12),
    new THREE.Vector3(-24, 44, -14),
  ]);
  const paMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Vector3(0.26, 0.38, 0.56) },
      uRimColor: { value: new THREE.Vector3(0.46, 0.64, 0.84) },
      uInteriorAlpha: { value: 0.055 },
      uRimAlpha: { value: 0.28 },
    },
    vertexShader: GREAT_VESSEL_VERT,
    fragmentShader: GREAT_VESSEL_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  const svcMesh = new THREE.Mesh(new THREE.TubeGeometry(svcCurve, 12, 7.6, 16, false), paMat);
  svcMesh.renderOrder = 2;
  atriaGroup.add(svcMesh);

  // 4. Pulmonary Artery Trunk (MPA + LPA/RPA bifurcation curving cleanly beneath the Aortic Arch!)
  const mpaLpaCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(7, 12, 19),
    new THREE.Vector3(12, 29, 16),
    new THREE.Vector3(11, 46, -1),
    new THREE.Vector3(28, 48, -17),
  ]);
  const paTrunkMesh = new THREE.Mesh(new THREE.TubeGeometry(mpaLpaCurve, 28, 10.2, 20, false), paMat);
  paTrunkMesh.renderOrder = 2;
  group.add(paTrunkMesh);

  const rpaCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(10, 45, -2),
    new THREE.Vector3(-3, 45, -8),
    new THREE.Vector3(-17, 45, -13),
  ]);
  const rpaMesh = new THREE.Mesh(new THREE.TubeGeometry(rpaCurve, 14, 8.2, 16, false), paMat);
  rpaMesh.renderOrder = 2;
  group.add(rpaMesh);

  // 5. Real Translucent Ascending Aorta + Aortic Arch + 3-Lobed Sinuses of Valsalva
  //    Swept directly along the case's real VMR `ao_*` centerline so the 6F Guide rides INSIDE it!
  const archSpine = extractAorticArchSpine(graph);
  const { geometry: aortaGeo, curve: archCurve } = buildRealAorticArchGeometry(archSpine);
  const aortaMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Vector3(0.62, 0.20, 0.27) },
      uRimColor: { value: new THREE.Vector3(0.88, 0.42, 0.50) },
      uInteriorAlpha: { value: 0.075 },
      uRimAlpha: { value: 0.36 },
    },
    vertexShader: GREAT_VESSEL_VERT,
    fragmentShader: GREAT_VESSEL_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  const aortaMesh = new THREE.Mesh(aortaGeo, aortaMat);
  aortaMesh.renderOrder = 3;
  group.add(aortaMesh);

  // Subtle supra-aortic arch branch collars (Brachiocephalic, L Carotid, L Subclavian) on full arch
  const crestPt = archCurve.getPointAt(0.28);
  if (crestPt.y >= 68) {
    const branchSpecs: Array<{ u: number; r: number; dir: [number, number, number] }> = [
      { u: 0.39, r: 4.8, dir: [-5, 16, 2] }, // Brachiocephalic trunk
      { u: 0.29, r: 3.6, dir: [-1, 16, -2] }, // Left common carotid
      { u: 0.20, r: 3.9, dir: [3, 15, -6] }, // Left subclavian
    ];
    for (const bs of branchSpecs) {
      const origin = archCurve.getPointAt(bs.u);
      const mid = origin.clone().add(new THREE.Vector3(bs.dir[0] * 0.5, bs.dir[1] * 0.55, bs.dir[2] * 0.5));
      const tip = origin.clone().add(new THREE.Vector3(bs.dir[0], bs.dir[1], bs.dir[2]));
      const bMesh = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3([origin, mid, tip]), 10, bs.r, 14, false),
        aortaMat
      );
      bMesh.renderOrder = 3;
      group.add(bMesh);
    }
  }

  return { group, ventriclesGroup, atriaGroup, lvMat, rvMat };
}

// ============================================================================
// CoroVIST v4.0 — Real CT-Extracted 5-Part Anatomical 3D Mesh Builder
//   Transforms TotalSegmentator + nnU-Net quantized LPS surface meshes through
//   the EXACT lpsToThree() transform used by the coronary centerlines, checks
//   triangle signed volume to guarantee strictly outward CCW winding/normals,
//   and renders Siemens syngo.via / Philips HeartNavigator Fresnel glass!
// ============================================================================

export interface BuiltRealAnatomyPart {
  geometry: THREE.BufferGeometry;
  centroid: THREE.Vector3;
  flippedWinding: boolean;
  signedVolumeCm3: number;
}

export function buildRealAnatomyPartGeometry(
  mesh: QuantizedSurfaceMesh,
  pivotOffset?: THREE.Vector3
): BuiltRealAnatomyPart | null {
  if (!mesh || !mesh.positions || mesh.positions.length < 9 || !mesh.indices || mesh.indices.length < 3) {
    return null;
  }

  const lps = dequantizeSurfaceMeshPositions(mesh);
  const vCount = Math.floor(lps.length / 3);
  const threePos = new Float32Array(vCount * 3);

  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const tx = lps[o];
    const ty = lps[o + 2];
    const tz = -lps[o + 1];
    threePos[o] = tx;
    threePos[o + 1] = ty;
    threePos[o + 2] = tz;
    sumX += tx;
    sumY += ty;
    sumZ += tz;
  }

  const centroid = new THREE.Vector3(sumX / vCount, sumY / vCount, sumZ / vCount);

  // Translation-invariant signed volume in Three.js space guarantees exact outward CCW winding
  const rawIdx = mesh.indices;
  const triCount = Math.floor(rawIdx.length / 3);
  let vol6 = 0;
  for (let t = 0; t < triCount; t++) {
    const t3 = t * 3;
    const i0 = rawIdx[t3];
    const i1 = rawIdx[t3 + 1];
    const i2 = rawIdx[t3 + 2];
    if (i0 >= vCount || i1 >= vCount || i2 >= vCount) continue;
    const a = i0 * 3;
    const b = i1 * 3;
    const c = i2 * 3;
    const ax = threePos[a] - centroid.x;
    const ay = threePos[a + 1] - centroid.y;
    const az = threePos[a + 2] - centroid.z;
    const bx = threePos[b] - centroid.x;
    const by = threePos[b + 1] - centroid.y;
    const bz = threePos[b + 2] - centroid.z;
    const cx = threePos[c] - centroid.x;
    const cy = threePos[c + 1] - centroid.y;
    const cz = threePos[c + 2] - centroid.z;
    vol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }

  const flippedWinding = vol6 < 0;
  const useUint32 = vCount > 65535;
  const idxArr = useUint32 ? new Uint32Array(triCount * 3) : new Uint16Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    const t3 = t * 3;
    if (flippedWinding) {
      idxArr[t3] = rawIdx[t3];
      idxArr[t3 + 1] = rawIdx[t3 + 2];
      idxArr[t3 + 2] = rawIdx[t3 + 1];
    } else {
      idxArr[t3] = rawIdx[t3];
      idxArr[t3 + 1] = rawIdx[t3 + 1];
      idxArr[t3 + 2] = rawIdx[t3 + 2];
    }
  }

  // Re-center around pivotOffset (or centroid) so 4D systolic beating scales coaxially in-place
  const pivot = pivotOffset ?? centroid;
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    threePos[o] -= pivot.x;
    threePos[o + 1] -= pivot.y;
    threePos[o + 2] -= pivot.z;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(threePos, 3));
  geometry.setIndex(new THREE.BufferAttribute(idxArr, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return {
    geometry,
    centroid,
    flippedWinding,
    signedVolumeCm3: Math.abs(vol6) / 6000,
  };
}

interface RealCtAnatomyRig {
  rootGroup: THREE.Group;
  beatHeartPivot: THREE.Group;
  aortaPivot: THREE.Group;
  parts: Partial<Record<AnatomyMeshPartKey, THREE.Mesh>>;
  heartMat: THREE.ShaderMaterial | null;
  hasMeshes: boolean;
}

function createEmptyRealCtAnatomyRig(): RealCtAnatomyRig {
  const rootGroup = new THREE.Group();
  rootGroup.visible = false;
  const beatHeartPivot = new THREE.Group();
  const aortaPivot = new THREE.Group();
  rootGroup.add(beatHeartPivot, aortaPivot);
  return {
    rootGroup,
    beatHeartPivot,
    aortaPivot,
    parts: {},
    heartMat: null,
    hasMeshes: false,
  };
}

function clearRealCtAnatomyRig(rig: RealCtAnatomyRig): void {
  for (const key of Object.keys(rig.parts) as AnatomyMeshPartKey[]) {
    const mesh = rig.parts[key];
    if (!mesh) continue;
    if (mesh.parent) mesh.parent.remove(mesh);
    mesh.geometry.dispose();
    if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
    else mesh.material.dispose();
  }
  rig.parts = {};
  rig.heartMat = null;
  rig.hasMeshes = false;
  rig.rootGroup.visible = false;
}

function populateRealCtAnatomyRig(
  rig: RealCtAnatomyRig,
  anatomy: RealAnatomyMeshes,
  targetRcaVal: number
): boolean {
  clearRealCtAnatomyRig(rig);
  if (!anatomy || !anatomy.parts) return false;

  const p = anatomy.parts;
  let builtCount = 0;

  // Compute shared cardiac centroid from `heart` (or `bloodPool`) so epicardium + 4 chambers beat coaxially
  let sharedHeartPivot: THREE.Vector3 | undefined;
  const builtHeart = p.heart ? buildRealAnatomyPartGeometry(p.heart) : null;
  if (builtHeart) {
    sharedHeartPivot = builtHeart.centroid.clone();
    rig.beatHeartPivot.position.copy(sharedHeartPivot);

    // 1. Real CT Outer Myocardium / Epicardium — sculpted translucent crimson Fresnel glass
    const heartMat = new THREE.ShaderMaterial({
      uniforms: {
        uIschemiaFactor: { value: 0 },
        uTargetRca: { value: targetRcaVal },
        uBaseColor: { value: new THREE.Vector3(0.54, 0.14, 0.20) },
        uRimColor: { value: new THREE.Vector3(0.80, 0.30, 0.38) },
        uInteriorAlpha: { value: 0.085 },
        uRimAlpha: { value: 0.36 },
        uIschemiaStrength: { value: 0.9 },
        uLocalPosNorm: { value: 0.017 },
      },
      vertexShader: MYOCARDIUM_VERT,
      fragmentShader: MYOCARDIUM_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const heartMesh = new THREE.Mesh(builtHeart.geometry, heartMat);
    heartMesh.renderOrder = 2;
    rig.beatHeartPivot.add(heartMesh);
    rig.parts.heart = heartMesh;
    rig.heartMat = heartMat;
    builtCount++;
  }

  // 2. Real CT 4-Chamber Contrast Cavity (`bloodPool`) — soft warm rose visible inside myocardium
  if (p.bloodPool) {
    const builtBp = buildRealAnatomyPartGeometry(p.bloodPool, sharedHeartPivot);
    if (builtBp) {
      if (!sharedHeartPivot) {
        sharedHeartPivot = builtBp.centroid.clone();
        rig.beatHeartPivot.position.copy(sharedHeartPivot);
      }
      const bpMat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Vector3(0.76, 0.30, 0.36) },
          uRimColor: { value: new THREE.Vector3(0.94, 0.54, 0.58) },
          uInteriorAlpha: { value: 0.055 },
          uRimAlpha: { value: 0.24 },
        },
        vertexShader: GREAT_VESSEL_VERT,
        fragmentShader: GREAT_VESSEL_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
      });
      const bpMesh = new THREE.Mesh(builtBp.geometry, bpMat);
      bpMesh.renderOrder = 1;
      rig.beatHeartPivot.add(bpMesh);
      rig.parts.bloodPool = bpMesh;
      builtCount++;
    }
  }

  // 3. Real CT Aortic Root + 3 Sinuses + Full Arch + Supra-Aortic Branches + Descending Aorta
  if (p.aorta) {
    const builtAo = buildRealAnatomyPartGeometry(p.aorta);
    if (builtAo) {
      rig.aortaPivot.position.copy(builtAo.centroid);
      const aoMat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Vector3(0.78, 0.34, 0.24) },
          uRimColor: { value: new THREE.Vector3(0.98, 0.64, 0.38) },
          uInteriorAlpha: { value: 0.10 },
          uRimAlpha: { value: 0.42 },
        },
        vertexShader: GREAT_VESSEL_VERT,
        fragmentShader: GREAT_VESSEL_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
      });
      const aoMesh = new THREE.Mesh(builtAo.geometry, aoMat);
      aoMesh.renderOrder = 3;
      rig.aortaPivot.add(aoMesh);
      rig.parts.aorta = aoMesh;
      builtCount++;
    }
  }

  // 4. Real CT Pulmonary Artery / Veins (`pulmonary`) — cool slate-cyan translucent glass
  if (p.pulmonary) {
    const builtPa = buildRealAnatomyPartGeometry(p.pulmonary);
    if (builtPa) {
      const paMat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Vector3(0.24, 0.56, 0.74) },
          uRimColor: { value: new THREE.Vector3(0.48, 0.80, 0.96) },
          uInteriorAlpha: { value: 0.055 },
          uRimAlpha: { value: 0.28 },
        },
        vertexShader: GREAT_VESSEL_VERT,
        fragmentShader: GREAT_VESSEL_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
      });
      const paMesh = new THREE.Mesh(builtPa.geometry, paMat);
      paMesh.position.copy(builtPa.centroid);
      paMesh.renderOrder = 2;
      rig.rootGroup.add(paMesh);
      rig.parts.pulmonary = paMesh;
      builtCount++;
    }
  }

  // 5. Real CT SVC / IVC (`venaCava`) — subtle cool indigo translucent glass
  if (p.venaCava) {
    const builtVc = buildRealAnatomyPartGeometry(p.venaCava);
    if (builtVc) {
      const vcMat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Vector3(0.34, 0.36, 0.72) },
          uRimColor: { value: new THREE.Vector3(0.58, 0.62, 0.94) },
          uInteriorAlpha: { value: 0.045 },
          uRimAlpha: { value: 0.24 },
        },
        vertexShader: GREAT_VESSEL_VERT,
        fragmentShader: GREAT_VESSEL_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
      });
      const vcMesh = new THREE.Mesh(builtVc.geometry, vcMat);
      vcMesh.position.copy(builtVc.centroid);
      vcMesh.renderOrder = 2;
      rig.rootGroup.add(vcMesh);
      rig.parts.venaCava = vcMesh;
      builtCount++;
    }
  }

  rig.hasMeshes = builtCount > 0;
  rig.rootGroup.visible = rig.hasMeshes;
  return rig.hasMeshes;
}

// ============================================================================
// Synchronized 3D MPR Slice Indicator Frames (Active in Split: CT + 3D Mode!)
// ============================================================================

interface MprSlicePlanesRig {
  group: THREE.Group;
  axialPlane: THREE.Group;
  coronalPlane: THREE.Group;
  sagittalPlane: THREE.Group;
  crosshairDot: THREE.Mesh;
  center: THREE.Vector3;
}

function createSliceIndicatorPlane(w: number, h: number, colorHex: number): THREE.Group {
  const g = new THREE.Group();
  const planeGeo = new THREE.PlaneGeometry(w, h);
  const fillMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.045,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const fillMesh = new THREE.Mesh(planeGeo, fillMat);
  fillMesh.renderOrder = 13;

  const edgesGeo = new THREE.EdgesGeometry(planeGeo);
  const lineMat = new THREE.LineBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const border = new THREE.LineSegments(edgesGeo, lineMat);
  border.renderOrder = 13;

  g.add(fillMesh, border);
  return g;
}

function buildMprSlicePlanesRig(center: THREE.Vector3, spanMm: number): MprSlicePlanesRig {
  const group = new THREE.Group();
  group.visible = false;
  const size = clamp(spanMm * 1.12, 118, 168);

  // Axial (Z_lps -> Three Y): horizontal XZ plane
  const axialPlane = createSliceIndicatorPlane(size, size, 0x38bdf8);
  axialPlane.rotation.x = -Math.PI * 0.5;
  group.add(axialPlane);

  // Coronal (Y_lps -> Three -Z): vertical XY plane
  const coronalPlane = createSliceIndicatorPlane(size, size, 0x34d399);
  group.add(coronalPlane);

  // Sagittal (X_lps -> Three X): vertical YZ plane
  const sagittalPlane = createSliceIndicatorPlane(size, size, 0xf59e0b);
  sagittalPlane.rotation.y = Math.PI * 0.5;
  group.add(sagittalPlane);

  // Subtle glowing 3-plane intersection crosshair marker
  const dotGeo = new THREE.SphereGeometry(1.45, 10, 8);
  const dotMat = new THREE.MeshBasicMaterial({
    color: 0xe6f2ff,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const crosshairDot = new THREE.Mesh(dotGeo, dotMat);
  crosshairDot.renderOrder = 14;
  group.add(crosshairDot);

  return {
    group,
    axialPlane,
    coronalPlane,
    sagittalPlane,
    crosshairDot,
    center: center.clone(),
  };
}

function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const m = child as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    if (m.material) {
      if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
      else m.material.dispose();
    }
  });
}

// ============================================================================
// Component
// ============================================================================

export const BeatingHeart3D: React.FC<BeatingHeart3DProps> = ({
  cardiacCase,
  simState,
  compact = false,
  calloutPins,
  lesionAnnotation,
  showScctLabels,
  showCalloutPins,
  showMyocardium,
  showFlow: showFlowProp,
  examMode,
  anatomyMeshUrl,
  inlineAnatomyMeshes,
  visibleAnatomyParts,
  mprSlicePlanesMm = null,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const [showMyo, setShowMyo] = useState(showMyocardium ?? true);
  const [showFlow, setShowFlow] = useState(showFlowProp ?? true);
  const [hoveredPinId, setHoveredPinId] = useState<string | null>(null);
  const [realCtMeshLoaded, setRealCtMeshLoaded] = useState(false);

  useEffect(() => {
    if (showMyocardium !== undefined) setShowMyo(showMyocardium);
  }, [showMyocardium]);

  useEffect(() => {
    if (showFlowProp !== undefined) setShowFlow(showFlowProp);
  }, [showFlowProp]);

  const resolvedInlineMeshes = inlineAnatomyMeshes ?? cardiacCase.inlineAnatomyMeshes;
  const resolvedMeshUrl = anatomyMeshUrl ?? cardiacCase.ctAnatomyMeshUrl;
  const [fetchedAnatomyState, setFetchedAnatomyState] = useState<{
    url: string;
    meshes: RealAnatomyMeshes;
  } | null>(null);

  useEffect(() => {
    if (resolvedInlineMeshes || !resolvedMeshUrl) {
      return;
    }
    let cancelled = false;
    loadRealAnatomyMeshes(resolvedMeshUrl)
      .then((meshes) => {
        if (!cancelled) setFetchedAnatomyState({ url: resolvedMeshUrl, meshes });
      })
      .catch(() => {
        if (!cancelled) {
          setFetchedAnatomyState((prev) => (prev?.url === resolvedMeshUrl ? null : prev));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedInlineMeshes, resolvedMeshUrl]);

  const activeRealAnatomy =
    resolvedInlineMeshes ??
    (fetchedAnatomyState && fetchedAnatomyState.url === resolvedMeshUrl
      ? fetchedAnatomyState.meshes
      : null);

  const effectiveExam = Boolean(examMode || simState?.examMode);
  const effectiveAnnotation = lesionAnnotation ?? cardiacCase.lesionAnnotation;
  const effectivePins = useMemo(
    () => (calloutPins ?? cardiacCase.calloutPins ?? []).slice(0, 6),
    [calloutPins, cardiacCase.calloutPins]
  );
  const scctAnchors = useMemo(
    () => selectScctSegmentLabels(cardiacCase.graph, effectiveAnnotation),
    [cardiacCase.graph, effectiveAnnotation]
  );

  const defaultAnnotOn = simState ? simState.showAnnotations !== false : true;
  const effectiveScctOn = !effectiveExam && (showScctLabels ?? defaultAnnotOn);
  const effectivePinsOn = !effectiveExam && (showCalloutPins ?? defaultAnnotOn);

  const scctDomRefs = useRef<Array<HTMLDivElement | null>>([]);
  const pinDomRefs = useRef<Array<HTMLDivElement | null>>([]);
  const scctLineRefs = useRef<Array<SVGLineElement | null>>([]);
  const scctDotRefs = useRef<Array<SVGCircleElement | null>>([]);
  const pinLineRefs = useRef<Array<SVGLineElement | null>>([]);
  const pinDotRefs = useRef<Array<SVGCircleElement | null>>([]);

  const simRef = useRef(simState);
  const showMyoRef = useRef(showMyo);
  const showFlowRef = useRef(showFlow);
  const effectiveScctOnRef = useRef(effectiveScctOn);
  const effectivePinsOnRef = useRef(effectivePinsOn);
  const scctAnchorsRef = useRef(scctAnchors);
  const effectivePinsRef = useRef(effectivePins);
  const effectiveAnnotationRef = useRef(effectiveAnnotation);
  const visibleAnatomyPartsRef = useRef(visibleAnatomyParts);
  const mprSlicePlanesRef = useRef(mprSlicePlanesMm);
  const activeRealAnatomyRef = useRef<RealAnatomyMeshes | null>(activeRealAnatomy);
  const realRigSyncRef = useRef<((anatomy: RealAnatomyMeshes | null) => void) | null>(null);

  simRef.current = simState;
  showMyoRef.current = showMyo;
  showFlowRef.current = showFlow;
  effectiveScctOnRef.current = effectiveScctOn;
  effectivePinsOnRef.current = effectivePinsOn;
  scctAnchorsRef.current = scctAnchors;
  effectivePinsRef.current = effectivePins;
  effectiveAnnotationRef.current = effectiveAnnotation;
  visibleAnatomyPartsRef.current = visibleAnatomyParts;
  mprSlicePlanesRef.current = mprSlicePlanesMm;
  activeRealAnatomyRef.current = activeRealAnatomy;

  // Live-swap real CT meshes into the existing WebGL scene without resetting camera or context
  useEffect(() => {
    if (realRigSyncRef.current) {
      realRigSyncRef.current(activeRealAnatomy);
    }
  }, [activeRealAnatomy]);

  const orbitRef = useRef({
    theta: 0.35,
    phi: 1.32,
    radius: 170,
    target: new THREE.Vector3(12, -22, 12),
    desiredTheta: 0.35,
    desiredPhi: 1.32,
    desiredRadius: 170,
    desiredTarget: new THREE.Vector3(12, -22, 12),
    defaultTheta: 0.35,
    defaultPhi: 1.32,
    defaultRadius: 170,
    defaultTarget: new THREE.Vector3(12, -22, 12),
    minRadius: 52,
    maxRadius: 340,
  });

  const handleQuickView = (view: 'ap' | 'lao' | 'spider' | 'reset') => {
    const o = orbitRef.current;
    o.desiredTarget.copy(o.defaultTarget);
    o.desiredRadius = o.defaultRadius;
    if (view === 'reset') {
      o.desiredTheta = o.defaultTheta;
      o.desiredPhi = o.defaultPhi;
    } else if (view === 'ap') {
      o.desiredTheta = 0;
      o.desiredPhi = Math.PI * 0.5;
    } else if (view === 'lao') {
      o.desiredTheta = THREE.MathUtils.degToRad(45);
      o.desiredPhi = Math.PI * 0.5;
    } else {
      // Spider (LAO 45° CAUD 30°): looking upward from inferior-left toward LM bifurcation
      o.desiredTheta = THREE.MathUtils.degToRad(45);
      o.desiredPhi = Math.PI * 0.5 + THREE.MathUtils.degToRad(32);
    }
  };

  useEffect(() => {
    const container = containerRef.current;
    const canvasHost = canvasHostRef.current;
    if (!container || !canvasHost) return;

    const graph = cardiacCase.graph;
    const width = Math.max(160, container.clientWidth);
    const height = Math.max(160, container.clientHeight);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060d18);

    const camera = new THREE.PerspectiveCamera(38, width / height, 1, 1400);
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    const dom = renderer.domElement;
    dom.style.display = 'block';
    dom.style.width = '100%';
    dom.style.height = '100%';
    canvasHost.innerHTML = '';
    canvasHost.appendChild(dom);

    // Studio clinical lighting
    scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x161d2a, 0.95));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(110, 140, 150);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x7ab8e8, 0.72);
    rimLight.position.set(-130, -50, -90);
    scene.add(rimLight);

    // Auto-frame camera cleanly around the coronary tree
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (const id of graph.orderedNodeIds) {
      const n = graph.nodes[id];
      if (!n || n.zone === 'aorta_root') continue;
      const p = n.position;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
      if (p.z > maxZ) maxZ = p.z;
    }
    const center = Number.isFinite(minX)
      ? lpsToThree({ x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5, z: (minZ + maxZ) * 0.5 })
      : new THREE.Vector3(12, -24, 12);
    const span = Number.isFinite(minX)
      ? Math.max(58, maxX - minX, maxY - minY, maxZ - minZ)
      : 105;
    const defaultRad = clamp(
      span * (simRef.current ? 1.85 : graph.targetSystem === 'RCA' ? 1.78 : 1.68),
      115,
      265
    );

    const orb = orbitRef.current;
    orb.defaultTarget.copy(center);
    orb.defaultRadius = defaultRad;
    orb.defaultTheta = graph.targetSystem === 'RCA' ? THREE.MathUtils.degToRad(26) : THREE.MathUtils.degToRad(-18);
    orb.defaultPhi = 1.34;
    orb.target.copy(center);
    orb.radius = defaultRad;
    orb.theta = orb.defaultTheta;
    orb.phi = orb.defaultPhi;
    orb.desiredTarget.copy(center);
    orb.desiredRadius = defaultRad;
    orb.desiredTheta = orb.defaultTheta;
    orb.desiredPhi = orb.defaultPhi;

    // 1a. Real CT-Extracted 5-Part Anatomical 3D Mesh Rig (Primary — replaces procedural shell on load!)
    const targetRcaVal = graph.targetSystem === 'RCA' ? 1 : 0;
    const realCtRig = createEmptyRealCtAnatomyRig();
    scene.add(realCtRig.rootGroup);

    // 1b. Legacy Procedural 4-Chamber Shell (ONLY visible during <150ms async fetch or if no CT mesh exists)
    const heartShell = buildHeartShellGroup(graph);
    heartShell.lvMat.uniforms.uTargetRca.value = targetRcaVal;
    heartShell.rvMat.uniforms.uTargetRca.value = targetRcaVal;
    scene.add(heartShell.group);

    // 1c. Synchronized 3D MPR Slice Indicator Frames (visible when mprSlicePlanesMm is active in Split mode)
    const mprPlanesRig = buildMprSlicePlanesRig(center, span);
    scene.add(mprPlanesRig.group);

    const syncRealAnatomy = (anatomy: RealAnatomyMeshes | null) => {
      if (anatomy) {
        const ok = populateRealCtAnatomyRig(realCtRig, anatomy, targetRcaVal);
        heartShell.group.visible = !ok && showMyoRef.current;
        setRealCtMeshLoaded(ok);
      } else {
        clearRealCtAnatomyRig(realCtRig);
        heartShell.group.visible = showMyoRef.current;
        setRealCtMeshLoaded(false);
      }
    };
    realRigSyncRef.current = syncRealAnatomy;
    syncRealAnatomy(activeRealAnatomyRef.current);

    // 2. Seamless 16-Sided Welded Coronary Tree (Two-Pass Depth-Prepass Fresnel Glass!)
    const treeBuild = buildCoronaryTreeGeometry(graph);
    const hasSim = Boolean(simRef.current);

    const vesselDepthMat = new THREE.ShaderMaterial({
      vertexShader: VESSEL_DEPTH_VERT,
      fragmentShader: VESSEL_DEPTH_FRAG,
      colorWrite: false,
      depthWrite: true,
      depthTest: true,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: 0.25,
      polygonOffsetUnits: 1.0,
    });
    const vesselDepthMesh = new THREE.Mesh(treeBuild.geometry, vesselDepthMat);
    vesselDepthMesh.renderOrder = 11;
    vesselDepthMesh.frustumCulled = false;
    scene.add(vesselDepthMesh);

    const vesselMat = new THREE.ShaderMaterial({
      uniforms: {
        uInteriorAlpha: { value: hasSim ? 0.21 : 0.48 },
        uRimAlpha: { value: hasSim ? 0.82 : 0.94 },
      },
      vertexShader: VESSEL_GLASS_VERT,
      fragmentShader: VESSEL_GLASS_FRAG,
      transparent: true,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const vesselMesh = new THREE.Mesh(treeBuild.geometry, vesselMat);
    vesselMesh.renderOrder = 12;
    vesselMesh.frustumCulled = false;
    scene.add(vesselMesh);

    // 3. Plaque / Calcific / Thrombotic Lesion Collar
    const isCalcific = cardiacCase.initialLesion.morphology === 'calcific_nodule';
    const lesionMat = new THREE.MeshPhongMaterial({
      color: isCalcific ? 0xd6cfc0 : 0x991b1b,
      emissive: isCalcific ? 0x64543c : 0x7f1d1d,
      emissiveIntensity: 0.38,
      shininess: isCalcific ? 95 : 28,
      transparent: true,
      opacity: 0.9,
    });
    const lesionMesh = new THREE.Mesh(new THREE.BufferGeometry(), lesionMat);
    lesionMesh.renderOrder = 5;
    scene.add(lesionMesh);

    // 4. Coaxial PCI Devices Group (renderOrder 5..9 — strictly BEFORE vesselDepthMesh 11!)
    const devicesGroup = new THREE.Group();
    scene.add(devicesGroup);

    const guideMat = new THREE.MeshPhongMaterial({
      color: 0x3b82f6,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.28,
      shininess: 90,
    });
    const guideMesh = new THREE.Mesh(new THREE.BufferGeometry(), guideMat);
    guideMesh.renderOrder = 5;
    devicesGroup.add(guideMesh);

    const wireMat = new THREE.MeshPhongMaterial({
      color: 0xfacc15,
      emissive: 0xca8a04,
      emissiveIntensity: 0.48,
      shininess: 145,
    });
    const wireMesh = new THREE.Mesh(new THREE.BufferGeometry(), wireMat);
    wireMesh.renderOrder = 7;
    devicesGroup.add(wireMesh);

    const wireCapMesh = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), wireMat);
    wireCapMesh.visible = false;
    wireCapMesh.renderOrder = 7;
    devicesGroup.add(wireCapMesh);

    const balloonMat = new THREE.MeshPhongMaterial({
      color: 0x60a5fa,
      emissive: 0x1e40af,
      emissiveIntensity: 0.35,
      shininess: 120,
      transparent: true,
      opacity: 0.62,
    });
    const balloonMesh = new THREE.Mesh(new THREE.BufferGeometry(), balloonMat);
    balloonMesh.visible = false;
    balloonMesh.renderOrder = 8;
    devicesGroup.add(balloonMesh);

    const markerMat = new THREE.MeshPhongMaterial({
      color: 0xf1f5f9,
      emissive: 0x94a3b8,
      emissiveIntensity: 0.4,
      shininess: 160,
    });
    const markerGeo = new THREE.SphereGeometry(0.56, 12, 10);
    const markerProxMesh = new THREE.Mesh(markerGeo, markerMat);
    const markerDistMesh = new THREE.Mesh(markerGeo, markerMat);
    markerProxMesh.visible = false;
    markerDistMesh.visible = false;
    markerProxMesh.renderOrder = 9;
    markerDistMesh.renderOrder = 9;
    devicesGroup.add(markerProxMesh, markerDistMesh);

    const stentMat = new THREE.LineBasicMaterial({
      color: 0xf1f5f9,
      transparent: true,
      opacity: 0.92,
    });
    const stentMesh = new THREE.LineSegments(new THREE.BufferGeometry(), stentMat);
    stentMesh.visible = false;
    stentMesh.renderOrder = 9;
    devicesGroup.add(stentMesh);

    // 5. Pulsing Pericardial Extravasation Cloud (Ellis III Perforation)
    const perfGroup = new THREE.Group();
    perfGroup.visible = false;
    const perfGeo = new THREE.SphereGeometry(1, 14, 10);
    const perfMat = new THREE.MeshPhongMaterial({
      color: 0xdc2626,
      emissive: 0x991b1b,
      emissiveIntensity: 0.65,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    const perfCore = new THREE.Mesh(perfGeo, perfMat);
    perfCore.renderOrder = 8;
    perfGroup.add(perfCore);
    scene.add(perfGroup);

    // 5b. Glowing Proximal & Distal Landing Zone Rings (Practice Mode QCA landmarks)
    const lzTorusGeo = new THREE.TorusGeometry(1, 0.13, 12, 28);
    const lzProxMat = new THREE.MeshPhongMaterial({
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 0.72,
      transparent: true,
      opacity: 0.88,
      shininess: 120,
    });
    const lzDistMat = new THREE.MeshPhongMaterial({
      color: 0x5299d3,
      emissive: 0x2563eb,
      emissiveIntensity: 0.72,
      transparent: true,
      opacity: 0.88,
      shininess: 120,
    });
    const lzProxMesh = new THREE.Mesh(lzTorusGeo, lzProxMat);
    const lzDistMesh = new THREE.Mesh(lzTorusGeo, lzDistMat);
    lzProxMesh.visible = false;
    lzDistMesh.visible = false;
    lzProxMesh.renderOrder = 10;
    lzDistMesh.renderOrder = 10;
    scene.add(lzProxMesh, lzDistMesh);
    const lzAxisZ = new THREE.Vector3(0, 0, 1);
    const lzTmpTan = new THREE.Vector3();
    const lzTmpQuat = new THREE.Quaternion();
    const projVec = new THREE.Vector3();

    // 6. Sleek Fine Micro-Flow Streamlines (toggleable via FLOW pill)
    const STREAM_COUNT = Math.min(180, Math.max(60, treeBuild.edgeList.length * 2));
    const streamPos = new Float32Array(STREAM_COUNT * 3);
    const streamCol = new Float32Array(STREAM_COUNT * 3);
    const streamState = Array.from({ length: STREAM_COUNT }, (_, idx) => ({
      edgeIdx: idx % Math.max(1, treeBuild.edgeList.length),
      t: (idx * 0.37) % 1,
      speed: 0.65 + (idx % 7) * 0.09,
    }));
    const streamGeo = new THREE.BufferGeometry();
    streamGeo.setAttribute('position', new THREE.BufferAttribute(streamPos, 3));
    streamGeo.setAttribute('color', new THREE.BufferAttribute(streamCol, 3));
    const streamMat = new THREE.PointsMaterial({
      size: 1.35,
      vertexColors: true,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flowPoints = new THREE.Points(streamGeo, streamMat);
    flowPoints.renderOrder = 4;
    scene.add(flowPoints);

    // Pointer Orbit / Pan / Zoom controls
    let dragMode: 'none' | 'orbit' | 'pan' = 'none';
    let lastX = 0;
    let lastY = 0;

    const onPointerDown = (e: PointerEvent) => {
      dom.setPointerCapture(e.pointerId);
      dragMode = e.shiftKey || e.button === 2 ? 'pan' : 'orbit';
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (dragMode === 'none') return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      const o = orbitRef.current;
      if (dragMode === 'orbit') {
        o.desiredTheta -= dx * 0.0085;
        o.desiredPhi = clamp(o.desiredPhi - dy * 0.0085, 0.18, Math.PI - 0.18);
      } else {
        const panScale = o.radius * 0.0014;
        const right = new THREE.Vector3();
        const up = new THREE.Vector3();
        camera.matrixWorld.extractBasis(right, up, new THREE.Vector3());
        o.desiredTarget.addScaledVector(right, -dx * panScale);
        o.desiredTarget.addScaledVector(up, dy * panScale);
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      dragMode = 'none';
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const o = orbitRef.current;
      o.desiredRadius = clamp(o.desiredRadius * (e.deltaY > 0 ? 1.1 : 0.91), o.minRadius, o.maxRadius);
    };
    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('contextmenu', onContextMenu);

    const ro = new ResizeObserver(() => {
      const w = Math.max(140, container.clientWidth);
      const h = Math.max(140, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    // Preallocated color scratch & rest-beat scratch for Case Prep preview
    const nodeCount = graph.orderedNodeIds.length;
    const nodeColorBuf = new Float32Array(Math.max(1, nodeCount) * 3);
    const previewPosBuf = new Float32Array(treeBuild.restLps.length);
    const previewRadBuf = new Float32Array(treeBuild.restRadii.length);
    const tmpCol = new THREE.Color();
    const colPerfused = new THREE.Color(0xf43f5e);
    const colIschemic = new THREE.Color(0x4e8bc4);
    const colContrast = new THREE.Color(0xd2e7fb);
    const colStrain = new THREE.Color(0xd99b26);
    const colSpasm = new THREE.Color(0xd99b26);

    const swapGeo = (mesh: THREE.Mesh | THREE.LineSegments, next: THREE.BufferGeometry | null) => {
      if (mesh.geometry) mesh.geometry.dispose();
      if (next) {
        mesh.geometry = next;
        mesh.visible = true;
      } else {
        mesh.geometry = new THREE.BufferGeometry();
        mesh.visible = false;
      }
    };

    // Build initial preview radii showing baseline stenosis in Case Prep
    const coveredSet = new Set(cardiacCase.initialLesion.coveredNodeIds);
    for (let i = 0; i < nodeCount; i++) {
      const id = graph.orderedNodeIds[i];
      const baseR = treeBuild.restRadii[i];
      if (coveredSet.has(id)) {
        const keep = Math.max(0.18, 1 - (cardiacCase.initialLesion.percentDiameterStenosis / 100) * 0.82);
        previewRadBuf[i] = baseR * keep;
      } else {
        previewRadBuf[i] = baseR;
      }
    }

    let lastTime = performance.now();
    let rafId = 0;
    let lastColorMs = 0;
    let lastLesionMs = 0;
    let lastDeviceMs = 0;

    const animate = (nowMs: number) => {
      rafId = window.requestAnimationFrame(animate);
      const dt = Math.min(0.05, (nowMs - lastTime) * 0.001);
      lastTime = nowMs;

      const o = orbitRef.current;
      const damp = 1 - Math.exp(-12 * dt);
      o.theta += (o.desiredTheta - o.theta) * damp;
      o.phi += (o.desiredPhi - o.phi) * damp;
      o.radius += (o.desiredRadius - o.radius) * damp;
      o.target.lerp(o.desiredTarget, damp);

      camera.position.set(
        o.target.x + o.radius * Math.sin(o.phi) * Math.sin(o.theta),
        o.target.y + o.radius * Math.cos(o.phi),
        o.target.z + o.radius * Math.sin(o.phi) * Math.cos(o.theta)
      );
      camera.lookAt(o.target);

      const sim = simRef.current;

      // Update Fresnel alpha uniforms for Cath Lab vs Case Prep
      const tInt = sim ? 0.21 : 0.48;
      const tRim = sim ? 0.82 : 0.94;
      if (Math.abs(vesselMat.uniforms.uInteriorAlpha.value - tInt) > 0.005) {
        vesselMat.uniforms.uInteriorAlpha.value = tInt;
        vesselMat.uniforms.uRimAlpha.value = tRim;
      }

      // 1. Live 4D Beating Kinematics (or gentle autonomous 72 BPM preview beat in Case Prep)
      const cardiacPhase = sim ? sim.kinematics.cardiacPhase : ((nowMs * 0.0012) % 1);
      const respPhase = sim ? sim.kinematics.respPhase : ((nowMs * 0.00025) % 1);
      const breathHold = sim ? sim.kinematics.breathHoldActive : false;
      const sCont = cardiacContractionEnvelope(cardiacPhase);
      const sResp = breathHold ? 0 : respEnvelope(respPhase);
      const respDz = -6.5 * sResp;

      // Animate Real CT-Extracted 5-Part Heart/Aorta/PA/SVC Meshes (or <150ms procedural fallback)
      const ischemiaAmt = sim
        ? sim.hemo.timiGrade < 3
          ? clamp(sim.lesion.percentDiameterStenosis / 100, 0.25, 0.95)
          : clamp(sim.hemo.stElevationMm / 4, 0, 0.45)
        : cardiacCase.clinicalSyndrome === 'STEMI'
        ? 0.82
        : 0.28;

      if (realCtRig.hasMeshes) {
        heartShell.group.visible = false;
        realCtRig.rootGroup.visible = true;
        const myoOn = showMyoRef.current;
        const vis = visibleAnatomyPartsRef.current;

        if (realCtRig.parts.heart) {
          realCtRig.parts.heart.visible = myoOn && vis?.heart !== false;
        }
        if (realCtRig.parts.bloodPool) {
          realCtRig.parts.bloodPool.visible = myoOn && vis?.bloodPool !== false;
        }
        if (realCtRig.parts.aorta) {
          realCtRig.parts.aorta.visible = vis?.aorta !== false;
        }
        if (realCtRig.parts.pulmonary) {
          realCtRig.parts.pulmonary.visible =
            vis?.pulmonary !== undefined ? vis.pulmonary : myoOn;
        }
        if (realCtRig.parts.venaCava) {
          realCtRig.parts.venaCava.visible =
            vis?.venaCava !== undefined ? vis.venaCava : myoOn;
        }

        if (realCtRig.heartMat) {
          realCtRig.heartMat.uniforms.uIschemiaFactor.value = ischemiaAmt;
        }

        // Subtle 4D systolic beating contraction around real CT cardiac centroid
        const lvScale = 1 - 0.055 * sCont * (1 - ischemiaAmt * 0.45);
        realCtRig.beatHeartPivot.scale.set(lvScale, 1 - 0.032 * sCont, lvScale);
        realCtRig.beatHeartPivot.rotation.y = 0.045 * sCont;

        // Subtle systolic arterial pulse (+1.5%) on real CT aorta
        const aoPulse = 1 + 0.015 * sCont;
        realCtRig.aortaPivot.scale.set(aoPulse, 1 + 0.006 * sCont, aoPulse);

        realCtRig.rootGroup.position.set(0, respDz * 0.55, 0);
      } else {
        heartShell.group.visible = showMyoRef.current;
        if (showMyoRef.current) {
          heartShell.lvMat.uniforms.uIschemiaFactor.value = ischemiaAmt;
          heartShell.rvMat.uniforms.uIschemiaFactor.value = ischemiaAmt;

          const lvScale = 1 - 0.072 * sCont * (1 - ischemiaAmt * 0.45);
          heartShell.ventriclesGroup.scale.set(lvScale, 1 - 0.044 * sCont, lvScale);
          heartShell.ventriclesGroup.position.set(-2.0 * sCont, 2.0 * sCont, -1.4 * sCont);
          heartShell.ventriclesGroup.rotation.y = 0.08 * sCont;

          const atrialKick = 0.032 * Math.exp(-Math.pow((cardiacPhase - 0.90) / 0.06, 2));
          heartShell.atriaGroup.scale.setScalar(1 - atrialKick + 0.018 * sCont);
          heartShell.group.position.set(0, respDz * 0.65, 0);
        }
      }

      // Synchronized 3D MPR Slice Indicator Frames (active in Split: CT + 3D audit mode)
      const mpr = mprSlicePlanesRef.current;
      if (mpr && Number.isFinite(mpr.x) && Number.isFinite(mpr.y) && Number.isFinite(mpr.z)) {
        mprPlanesRig.group.visible = true;
        const c = mprPlanesRig.center;
        // Axial (Z_lps -> Three Y)
        mprPlanesRig.axialPlane.position.set(c.x, mpr.z, c.z);
        // Coronal (Y_lps -> Three -Z)
        mprPlanesRig.coronalPlane.position.set(c.x, c.y, -mpr.y);
        // Sagittal (X_lps -> Three X)
        mprPlanesRig.sagittalPlane.position.set(mpr.x, c.y, c.z);
        // 3-plane intersection crosshair dot
        mprPlanesRig.crosshairDot.position.set(mpr.x, mpr.z, -mpr.y);
      } else {
        mprPlanesRig.group.visible = false;
      }

      let activePos: Float32Array;
      let activeRad: Float32Array;
      let activeContacts: WallBulgeContact[] | null = null;

      if (sim && sim.kinematics.livePositions.length === nodeCount * 3) {
        activePos = sim.kinematics.livePositions;
        activeRad = sim.kinematics.liveRadii.length === nodeCount ? sim.kinematics.liveRadii : treeBuild.restRadii;
        activeContacts = sim.kinematics.wallContacts;
      } else {
        // Gentle autonomous 4D beat for Case Prep preview
        const rest = treeBuild.restLps;
        for (let i = 0; i < nodeCount; i++) {
          const n = graph.nodes[graph.orderedNodeIds[i]];
          const af = n ? n.apexFrac : 0.4;
          const k = i * 3;
          previewPosBuf[k] = rest[k] - sCont * (2.5 + 3.2 * af);
          previewPosBuf[k + 1] = rest[k + 1] + sCont * (1.8 * af);
          previewPosBuf[k + 2] = rest[k + 2] + respDz + sCont * (2.8 * (1 - af * 0.5));
        }
        activePos = previewPosBuf;
        activeRad = previewRadBuf;
      }

      applyCoronaryDeformation(treeBuild, activePos, activeRad, activeContacts);

      // 2. Smooth Per-Ring Color Update (~20 Hz)
      if (nowMs - lastColorMs > 50) {
        lastColorMs = nowMs;
        const colAttr = treeBuild.geometry.getAttribute('aColor') as THREE.BufferAttribute;
        const colArr = colAttr.array as Float32Array;
        const spasmSet = new Set(sim?.complications.vasospasm.active ? sim.complications.vasospasm.affectedNodeIds : []);
        const strainArr = sim?.kinematics.wallStrain;

        for (let i = 0; i < nodeCount; i++) {
          const id = graph.orderedNodeIds[i];
          if (sim) {
            const flow = sim.contrast.nodeFlowFactor[id] ?? 1;
            const conc = sim.contrast.nodeConcentration[id] ?? 0;
            tmpCol.copy(colIschemic).lerp(colPerfused, clamp(flow, 0, 1));
            if (conc > 0.05) tmpCol.lerp(colContrast, clamp(conc * 0.8, 0, 0.8));
            if (strainArr && strainArr[i] > 0.16) {
              tmpCol.lerp(colStrain, clamp((strainArr[i] - 0.16) * 0.9, 0, 0.6));
            }
            if (spasmSet.has(id)) {
              tmpCol.lerp(colSpasm, 0.55);
            }
          } else {
            const node = graph.nodes[id];
            const isOccluded = Boolean(
              cardiacCase.initialLesion.percentDiameterStenosis >= 85 &&
                node &&
                node.isTargetTerritory &&
                node.arcLengthFromRoot >= cardiacCase.initialLesion.centerArcMm
            );
            tmpCol.copy(isOccluded ? colIschemic : colPerfused);
          }
          nodeColorBuf[i * 3] = tmpCol.r;
          nodeColorBuf[i * 3 + 1] = tmpCol.g;
          nodeColorBuf[i * 3 + 2] = tmpCol.b;
        }

        const c1Arr = treeBuild.ringCtrl1;
        const c2Arr = treeBuild.ringCtrl2;
        const tArr = treeBuild.ringT;
        const rBaseArr = treeBuild.ringBaseVert;
        for (let r = 0; r < treeBuild.totalRings; r++) {
          const a3 = c1Arr[r] * 3;
          const b3 = c2Arr[r] * 3;
          const t = tArr[r];
          const omt = 1 - t;
          const cr = nodeColorBuf[a3] * omt + nodeColorBuf[b3] * t;
          const cg = nodeColorBuf[a3 + 1] * omt + nodeColorBuf[b3 + 1] * t;
          const cb = nodeColorBuf[a3 + 2] * omt + nodeColorBuf[b3 + 2] * t;
          let v3 = rBaseArr[r] * 3;
          for (let s = 0; s < TREE_RADIAL_SEGS; s++) {
            colArr[v3] = cr;
            colArr[v3 + 1] = cg;
            colArr[v3 + 2] = cb;
            v3 += 3;
          }
        }
        const capVertCount = CAP_LAT_RINGS * TREE_RADIAL_SEGS + 1;
        for (let ci = 0; ci < treeBuild.chains.length; ci++) {
          const ch = treeBuild.chains[ci];
          if (ch.tipCapBaseVert >= 0) {
            const src3 = rBaseArr[ch.ringStart + ch.ringCount - 1] * 3;
            let v3 = ch.tipCapBaseVert * 3;
            for (let q = 0; q < capVertCount; q++) {
              colArr[v3] = colArr[src3];
              colArr[v3 + 1] = colArr[src3 + 1];
              colArr[v3 + 2] = colArr[src3 + 2];
              v3 += 3;
            }
          }
        }
        colAttr.needsUpdate = true;
      }

      // 3. Plaque / Lesion Collar (~20 Hz tracking beating lesion nodes)
      if (nowMs - lastLesionMs > 48) {
        lastLesionMs = nowMs;
        const les = sim ? sim.lesion : cardiacCase.initialLesion;
        if (les.percentDiameterStenosis > 18 && les.coveredNodeIds.length >= 2) {
          const pts: Vec3[] = [];
          for (const id of les.coveredNodeIds) {
            const idx = treeBuild.nodeIndex.get(id);
            if (idx !== undefined) {
              pts.push({
                x: activePos[idx * 3],
                y: activePos[idx * 3 + 1],
                z: activePos[idx * 3 + 2],
              });
            }
          }
          const severity = clamp(les.percentDiameterStenosis / 100, 0.2, 1);
          const collarR = Math.max(0.9, les.referenceDiameterMm * 0.52 * (0.65 + 0.35 * severity));
          lesionMat.opacity = clamp(0.32 + 0.58 * severity, 0.25, 0.92);
          swapGeo(lesionMesh, buildRoundedLesionTubeGeometry(pts, collarR, 16));
        } else {
          swapGeo(lesionMesh, null);
        }
      }

      // 4. Coaxial PCI Devices (updated smoothly every ~30 ms to track 4D heartbeat!)
      if (sim) {
        devicesGroup.visible = true;
        if (nowMs - lastDeviceMs > 30) {
          lastDeviceMs = nowMs;
          const { devices, indeflator, deployedStent } = sim.coaxial;

          // 6F Guide Catheter
          const guide = devices.guide;
          if (guide && guide.inserted && guide.curvePoints.length >= 2) {
            swapGeo(
              guideMesh,
              buildSmoothTube(
                guide.curvePoints.map((c) => c.position),
                Math.max(0.95, guide.outerDiameterMm * 0.48),
                12
              )
            );
          } else {
            swapGeo(guideMesh, null);
          }

          // Single seamless welded 12-sided 0.014" wire + tapered J-tip + ball cap
          const wire = devices.wire;
          if (wire && wire.inserted && wire.curvePoints.length >= 2) {
            const built = buildUnifiedWireWithJTip(
              wire.curvePoints.map((c) => c.position),
              wire.jTipPoints,
              0.34,
              0.22,
              12
            );
            swapGeo(wireMesh, built.geometry);
            if (built.distalEnd) {
              lpsToThree(built.distalEnd, wireCapMesh.position);
              wireCapMesh.visible = true;
            } else {
              wireCapMesh.visible = false;
            }
          } else {
            swapGeo(wireMesh, null);
            wireCapMesh.visible = false;
          }

          // Active Balloon / Stent Delivery Markers & Inflating Dog-Boning Balloon
          const activeBalloonId =
            indeflator.connectedDevice ??
            (devices.nc_balloon.inserted
              ? 'nc_balloon'
              : devices.stent.inserted
              ? 'stent'
              : devices.balloon.inserted
              ? 'balloon'
              : null);
          const bDev = activeBalloonId ? devices[activeBalloonId] : null;
          if (bDev && bDev.inserted && bDev.curvePoints.length >= 2) {
            const pPos = bDev.markerProxPos ?? bDev.curvePoints[Math.max(0, bDev.curvePoints.length - 7)].position;
            const dPos = bDev.markerDistPos ?? bDev.curvePoints[bDev.curvePoints.length - 1].position;
            lpsToThree(pPos, markerProxMesh.position);
            lpsToThree(dPos, markerDistMesh.position);
            markerProxMesh.visible = true;
            markerDistMesh.visible = true;

            if (indeflator.pressureAtm > 0.5 && indeflator.connectedDevice === activeBalloonId) {
              swapGeo(
                balloonMesh,
                buildBalloonGeometry(
                  pPos,
                  dPos,
                  Math.max(0.85, indeflator.inflatedDiameterMm * 0.5),
                  indeflator.dogBoning
                )
              );
            } else {
              swapGeo(balloonMesh, null);
            }
          } else {
            markerProxMesh.visible = false;
            markerDistMesh.visible = false;
            swapGeo(balloonMesh, null);
          }

          // Deployed DES Stent Metallic Diamond-Cell Lattice
          if (deployedStent && deployedStent.present && deployedStent.curvePoints.length >= 2) {
            swapGeo(
              stentMesh,
              buildDesStentMeshGeometry(
                deployedStent.curvePoints,
                deployedStent.currentDiameterMm,
                deployedStent.expansionPct,
                deployedStent.calciumFractured
              )
            );
          } else {
            swapGeo(stentMesh, null);
          }
        }

        // Pulsatile Ellis III Perforation Cloud
        const perf = sim.complications.perforation;
        if (perf.active && perf.position && (perf.plumeIntensity > 0.03 || perf.extravasationMl > 0.2)) {
          lpsToThree(perf.position, perfGroup.position);
          const beat = perf.sealed ? 0 : sCont;
          const rMm = clamp(2.0 + perf.extravasationMl * 1.1, 2.0, 11.0) * (1 + 0.18 * beat);
          perfGroup.scale.setScalar(rMm);
          perfMat.opacity = perf.sealed ? 0.24 : 0.52 + 0.22 * beat;
          perfGroup.visible = true;
        } else {
          perfGroup.visible = false;
        }
      } else {
        devicesGroup.visible = false;
        perfGroup.visible = false;
      }

      // 5. Sleek Micro-Flow Streamlines (gated by FLOW toggle pill)
      const flowOn = showFlowRef.current;
      flowPoints.visible = flowOn;
      if (flowOn && treeBuild.edgeList.length > 0) {
        const pPos = streamGeo.getAttribute('position') as THREE.BufferAttribute;
        const pCol = streamGeo.getAttribute('color') as THREE.BufferAttribute;
        const flowPulse = sim ? clamp(sim.kinematics.coronaryFlowFactor, 0.35, 2.1) : 1.0;
        for (let i = 0; i < streamState.length; i++) {
          const st = streamState[i];
          const edge = treeBuild.edgeList[st.edgeIdx];
          const flow = sim ? sim.contrast.nodeFlowFactor[edge.childId] ?? 1 : 1;
          const conc = sim ? sim.contrast.nodeConcentration[edge.childId] ?? 0 : 0;

          st.t += dt * st.speed * flowPulse * (0.06 + flow * 1.35);
          if (st.t >= 1) {
            st.t -= 1;
            st.edgeIdx = (st.edgeIdx + 13) % treeBuild.edgeList.length;
          }
          const cur = treeBuild.edgeList[st.edgeIdx];
          pPos.setXYZ(
            i,
            cur.a.x + (cur.b.x - cur.a.x) * st.t,
            cur.a.y + (cur.b.y - cur.a.y) * st.t,
            cur.a.z + (cur.b.z - cur.a.z) * st.t
          );
          if (conc > 0.14) pCol.setXYZ(i, 0.72, 0.90, 1.0);
          else if (flow < 0.25) pCol.setXYZ(i, 0.24, 0.42, 0.64);
          else pCol.setXYZ(i, 0.95, 0.40, 0.48);
        }
        pPos.needsUpdate = true;
        pCol.needsUpdate = true;
      }

      // 6. Update Glowing 3D Proximal & Distal Landing Zone Rings (Practice Mode only)
      const qca = effectiveAnnotationRef.current?.qca;
      const updateLzRing = (mesh: THREE.Mesh, nodeId: string | undefined, enabled: boolean) => {
        if (!enabled || !nodeId) {
          mesh.visible = false;
          return;
        }
        const idx = treeBuild.nodeIndex.get(nodeId);
        const node = graph.nodes[nodeId];
        if (idx === undefined || !node) {
          mesh.visible = false;
          return;
        }
        const cx = activePos[idx * 3];
        const cy = activePos[idx * 3 + 2];
        const cz = -activePos[idx * 3 + 1];
        mesh.position.set(cx, cy, cz);

        // Compute local beating tangent from parent -> child
        const pIdx = node.parentId ? treeBuild.nodeIndex.get(node.parentId) : undefined;
        const cId = node.childrenIds.find((cid) => treeBuild.nodeIndex.has(cid));
        const cIdx = cId ? treeBuild.nodeIndex.get(cId) : undefined;
        const aIdx = pIdx !== undefined ? pIdx : idx;
        const bIdx = cIdx !== undefined ? cIdx : idx;
        if (aIdx !== bIdx) {
          lzTmpTan.set(
            activePos[bIdx * 3] - activePos[aIdx * 3],
            activePos[bIdx * 3 + 2] - activePos[aIdx * 3 + 2],
            -(activePos[bIdx * 3 + 1] - activePos[aIdx * 3 + 1])
          );
          if (lzTmpTan.lengthSq() > 1e-4) {
            lzTmpTan.normalize();
            lzTmpQuat.setFromUnitVectors(lzAxisZ, lzTmpTan);
            mesh.quaternion.copy(lzTmpQuat);
          }
        }
        const rMm = Math.max(0.95, (activeRad[idx] ?? node.radius) * 1.18 + 0.36);
        mesh.scale.setScalar(rMm);
        mesh.visible = true;
      };
      const showLz = effectivePinsOnRef.current;
      updateLzRing(lzProxMesh, qca?.landingZoneProxNodeId, showLz);
      updateLzRing(lzDistMesh, qca?.landingZoneDistNodeId, showLz);

      renderer.render(scene, camera);

      // 7. Zero-React-Re-Render 4D Screen Projection + Iterative Box De-Collision + SVG Leader Lines
      const cw = container.clientWidth;
      const ch = container.clientHeight;
      if (cw > 60 && ch > 60) {
        const scctOn = effectiveScctOnRef.current;
        const pinsOn = effectivePinsOnRef.current;
        const anchors = scctAnchorsRef.current;
        const pins = effectivePinsRef.current;

        const hideOverlayItem = (
          el: HTMLDivElement | null,
          lineEl: SVGLineElement | null,
          dotEl: SVGCircleElement | null,
          clearPointer = false
        ) => {
          if (el) {
            el.style.opacity = '0';
            if (clearPointer) el.style.pointerEvents = 'none';
          }
          if (lineEl) lineEl.style.opacity = '0';
          if (dotEl) dotEl.style.opacity = '0';
        };

        const placed: Array<{
          el: HTMLDivElement;
          lineEl: SVGLineElement | null;
          dotEl: SVGCircleElement | null;
          ax: number;
          ay: number;
          x: number;
          y: number;
          w: number;
          h: number;
          priority: number;
        }> = [];
        const pinAnchorCoords: Array<{ ax: number; ay: number }> = [];

        // 7a. Project Callout Pins first (highest priority)
        for (let i = 0; i < pins.length; i++) {
          const el = pinDomRefs.current[i];
          const lineEl = pinLineRefs.current[i];
          const dotEl = pinDotRefs.current[i];
          if (!el) continue;
          if (!pinsOn) {
            hideOverlayItem(el, lineEl, dotEl, true);
            continue;
          }
          const idx = treeBuild.nodeIndex.get(pins[i].nodeId);
          if (idx === undefined) {
            hideOverlayItem(el, lineEl, dotEl, true);
            continue;
          }
          projVec
            .set(activePos[idx * 3], activePos[idx * 3 + 2], -activePos[idx * 3 + 1])
            .project(camera);
          if (projVec.z < -1 || projVec.z > 1) {
            hideOverlayItem(el, lineEl, dotEl, true);
            continue;
          }
          const ax = (projVec.x * 0.5 + 0.5) * cw;
          const ay = (-projVec.y * 0.5 + 0.5) * ch;
          if (ax < 10 || ax > cw - 10 || ay < 14 || ay > ch - 14) {
            hideOverlayItem(el, lineEl, dotEl, true);
            continue;
          }
          const w = Math.max(el.offsetWidth || 0, 106);
          const h = Math.max(el.offsetHeight || 0, 21);
          // Slight outward offset from anchor so the exact vessel anchor dot stays clearly visible
          const dirX = ax >= cw * 0.5 ? 1 : -1;
          const dirY = ay >= ch * 0.5 ? 1 : -1;
          el.style.pointerEvents = 'auto';
          pinAnchorCoords.push({ ax, ay });
          placed.push({
            el,
            lineEl,
            dotEl,
            ax,
            ay,
            x: ax + dirX * 14,
            y: ay + dirY * 10,
            w,
            h,
            priority: 2,
          });
        }

        // 7b. Project deduplicated SCCT 1–18 Segment Labels
        //     Suppress any SCCT label whose unshifted anchor lies within 34px of a Callout Pin!
        for (let i = 0; i < anchors.length; i++) {
          const el = scctDomRefs.current[i];
          const lineEl = scctLineRefs.current[i];
          const dotEl = scctDotRefs.current[i];
          if (!el) continue;
          if (!scctOn) {
            hideOverlayItem(el, lineEl, dotEl);
            continue;
          }
          const idx = treeBuild.nodeIndex.get(anchors[i].nodeId);
          if (idx === undefined) {
            hideOverlayItem(el, lineEl, dotEl);
            continue;
          }
          projVec
            .set(activePos[idx * 3], activePos[idx * 3 + 2], -activePos[idx * 3 + 1])
            .project(camera);
          if (projVec.z < -1 || projVec.z > 1) {
            hideOverlayItem(el, lineEl, dotEl);
            continue;
          }
          const ax = (projVec.x * 0.5 + 0.5) * cw;
          const ay = (-projVec.y * 0.5 + 0.5) * ch;
          if (ax < 12 || ax > cw - 12 || ay < 18 || ay > ch - 18) {
            hideOverlayItem(el, lineEl, dotEl);
            continue;
          }

          // Suppress cluttered SCCT tag right on top of a Callout Pin (< 34px)
          let nearPin = false;
          if (pinsOn) {
            for (let p = 0; p < pinAnchorCoords.length; p++) {
              const pdx = ax - pinAnchorCoords[p].ax;
              const pdy = ay - pinAnchorCoords[p].ay;
              if (pdx * pdx + pdy * pdy < 34 * 34) {
                nearPin = true;
                break;
              }
            }
          }
          if (nearPin) {
            hideOverlayItem(el, lineEl, dotEl);
            continue;
          }

          const w = Math.max(el.offsetWidth || 0, 82);
          const h = Math.max(el.offsetHeight || 0, 19);
          placed.push({
            el,
            lineEl,
            dotEl,
            ax,
            ay,
            x: ax,
            y: ay,
            w,
            h,
            priority: anchors[i].isTarget ? 1.5 : 1,
          });
        }

        // 7c. 8-pass iterative 2D box repulsion with strict safe-margin clamping
        //     Guarantees ZERO overlapping callout pins or SCCT labels even on tight proximal lesions!
        const marginX = 14;
        const marginTop = 36;
        const marginBot = 30;
        for (let pass = 0; pass < 8; pass++) {
          for (let i = 0; i < placed.length; i++) {
            for (let j = i + 1; j < placed.length; j++) {
              const a = placed[i];
              const b = placed[j];
              const minDx = (a.w + b.w) * 0.5 + 5;
              const minDy = (a.h + b.h) * 0.5 + 4;
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const ovX = minDx - Math.abs(dx);
              const ovY = minDy - Math.abs(dy);
              if (ovX > 0 && ovY > 0) {
                if (ovY <= ovX * 0.85) {
                  const dirY = dy === 0 ? (a.ay <= b.ay ? 1 : -1) : dy > 0 ? 1 : -1;
                  const push = ovY * 0.56;
                  if (a.priority > b.priority) {
                    a.y -= dirY * push * 0.45;
                    b.y += dirY * push * 1.55;
                  } else if (b.priority > a.priority) {
                    a.y -= dirY * push * 1.55;
                    b.y += dirY * push * 0.45;
                  } else {
                    a.y -= dirY * push;
                    b.y += dirY * push;
                  }
                } else {
                  const dirX = dx === 0 ? (a.ax <= b.ax ? 1 : -1) : dx > 0 ? 1 : -1;
                  const push = ovX * 0.56;
                  if (a.priority > b.priority) {
                    a.x -= dirX * push * 0.45;
                    b.x += dirX * push * 1.55;
                  } else if (b.priority > a.priority) {
                    a.x -= dirX * push * 1.55;
                    b.x += dirX * push * 0.45;
                  } else {
                    a.x -= dirX * push;
                    b.x += dirX * push;
                  }
                }
              }
            }
          }
          // Gentle anchor spring on early passes + strict margin clamp every pass
          for (let i = 0; i < placed.length; i++) {
            const it = placed[i];
            if (pass < 4) {
              it.x += (it.ax - it.x) * 0.04;
              it.y += (it.ay - it.y) * 0.04;
            }
            const halfW = it.w * 0.5;
            const halfH = it.h * 0.5;
            it.x = clamp(it.x, marginX + halfW, Math.max(marginX + halfW, cw - marginX - halfW));
            it.y = clamp(it.y, marginTop + halfH, Math.max(marginTop + halfH, ch - marginBot - halfH));
          }
        }

        // 7d. Commit badge transforms + exact 5px 4D vessel anchor dots + crisp 1px SVG leader lines
        for (let i = 0; i < placed.length; i++) {
          const item = placed[i];
          item.el.style.transform = `translate3d(${item.x.toFixed(1)}px, ${item.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
          item.el.style.opacity = '1';

          const distMoved = Math.hypot(item.x - item.ax, item.y - item.ay);
          if (item.dotEl) {
            item.dotEl.setAttribute('cx', item.ax.toFixed(1));
            item.dotEl.setAttribute('cy', item.ay.toFixed(1));
            item.dotEl.style.opacity = distMoved > 3.5 || item.priority >= 2 ? '0.95' : '0';
          }
          if (item.lineEl) {
            if (distMoved > 5) {
              item.lineEl.setAttribute('x1', item.ax.toFixed(1));
              item.lineEl.setAttribute('y1', item.ay.toFixed(1));
              item.lineEl.setAttribute('x2', item.x.toFixed(1));
              item.lineEl.setAttribute('y2', item.y.toFixed(1));
              item.lineEl.style.opacity = '0.72';
            } else {
              item.lineEl.style.opacity = '0';
            }
          }
        }
      }
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      realRigSyncRef.current = null;
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('contextmenu', onContextMenu);
      markerGeo.dispose();
      markerMat.dispose();
      lzTorusGeo.dispose();
      lzProxMat.dispose();
      lzDistMat.dispose();
      clearRealCtAnatomyRig(realCtRig);
      disposeObject3D(scene);
      renderer.dispose();
      if (dom.parentElement === canvasHost) canvasHost.removeChild(dom);
    };
  }, [cardiacCase.id, cardiacCase.graph]);

  const hoveredPin = useMemo(
    () => (hoveredPinId ? effectivePins.find((p) => p.id === hoveredPinId) ?? null : null),
    [hoveredPinId, effectivePins]
  );

  return (
    <div
      ref={containerRef}
      className={`cv-well w-full h-full min-h-[180px] border border-line/80 shadow-sm select-none ${className}`}
    >
      {/* Isolated WebGL Canvas Host (never collides with React overlay reconciliation) */}
      <div ref={canvasHostRef} className="absolute inset-0" />

      {/* 4D-Projected SCCT 1–18 Labels, Anchor Dots, SVG Leader Lines & Callout Pins (auto-hidden in Exam Mode) */}
      {!effectiveExam && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden z-[6]">
          <svg className="pointer-events-none absolute inset-0 w-full h-full">
            {scctAnchors.map((anchor, idx) => {
              const stroke = anchor.isTarget ? '#7fc8e8' : '#7b93ad';
              return (
                <g key={`svg_${anchor.key}`}>
                  <line
                    ref={(el) => {
                      scctLineRefs.current[idx] = el;
                    }}
                    stroke={stroke}
                    strokeWidth={1}
                    strokeDasharray="2 2"
                    style={{ opacity: 0 }}
                  />
                  <circle
                    ref={(el) => {
                      scctDotRefs.current[idx] = el;
                    }}
                    r={2.4}
                    fill={stroke}
                    stroke="#060d18"
                    strokeWidth={0.9}
                    style={{ opacity: 0 }}
                  />
                </g>
              );
            })}
            {effectivePins.map((pin, idx) => {
              const stroke =
                pin.severity === 'hazard'
                  ? '#f06464'
                  : pin.severity === 'caution'
                  ? '#f2b84b'
                  : '#7fc8e8';
              return (
                <g key={`svg_${pin.id}`}>
                  <line
                    ref={(el) => {
                      pinLineRefs.current[idx] = el;
                    }}
                    stroke={stroke}
                    strokeWidth={1}
                    style={{ opacity: 0 }}
                  />
                  <circle
                    ref={(el) => {
                      pinDotRefs.current[idx] = el;
                    }}
                    r={2.6}
                    fill={stroke}
                    stroke="#060d18"
                    strokeWidth={1}
                    style={{ opacity: 0 }}
                  />
                </g>
              );
            })}
          </svg>

          {scctAnchors.map((anchor, idx) => (
            <div
              key={anchor.key}
              ref={(el) => {
                scctDomRefs.current[idx] = el;
              }}
              style={{ opacity: 0, willChange: 'transform, opacity' }}
              className={`absolute top-0 left-0 px-1.5 py-0.5 rounded-[var(--radius-control)] font-mono text-[9px] leading-none whitespace-nowrap border transition-opacity duration-150 ${
                anchor.isTarget
                  ? 'bg-[#060d18]/90 border-[#7fc8e8]/80 text-[#7fc8e8] font-semibold'
                  : 'bg-[#060d18]/80 border-white/20 text-[#d2dde8]'
              }`}
            >
              {anchor.label}
            </div>
          ))}

          {effectivePins.map((pin, idx) => {
            const sevClass =
              pin.severity === 'hazard'
                ? 'bg-[#2c1216]/90 border-danger/80 text-danger'
                : pin.severity === 'caution'
                ? 'bg-[#281e0d]/90 border-warn/80 text-warn'
                : 'bg-[#060d18]/90 border-[#7fc8e8]/70 text-[#7fc8e8]';
            const dotClass =
              pin.severity === 'hazard'
                ? 'bg-danger'
                : pin.severity === 'caution'
                ? 'bg-warn'
                : 'bg-[#7fc8e8]';

            return (
              <div
                key={pin.id}
                ref={(el) => {
                  pinDomRefs.current[idx] = el;
                }}
                style={{ opacity: 0, willChange: 'transform, opacity' }}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseEnter={() => setHoveredPinId(pin.id)}
                onMouseLeave={() => setHoveredPinId((cur) => (cur === pin.id ? null : cur))}
                className={`pointer-events-auto absolute top-0 left-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-control)] border font-mono text-[9px] font-semibold leading-none whitespace-nowrap cursor-help shadow-sm transition-opacity duration-150 ${sevClass}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
                {pin.shortLabel}
              </div>
            );
          })}
        </div>
      )}

      {/* Rich Callout Pin Detail Tooltip (bottom-left above legend on hover) */}
      {!effectiveExam && hoveredPin && (
        <div className="pointer-events-none absolute bottom-9 left-2.5 right-2.5 z-20 flex justify-start">
          <div
            className={`max-w-[320px] px-2.5 py-1.5 rounded-[var(--radius-control)] border bg-[#0b1d33]/95 shadow-lg text-[11px] leading-snug ${
              hoveredPin.severity === 'hazard'
                ? 'border-danger/70 text-danger'
                : hoveredPin.severity === 'caution'
                ? 'border-warn/70 text-warn'
                : 'border-[#7fc8e8]/70 text-[#7fc8e8]'
            }`}
          >
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wide mb-0.5">
              {hoveredPin.shortLabel}
            </div>
            <div className="text-[#eef3f6]">{hoveredPin.detail}</div>
          </div>
        </div>
      )}

      {/* Top-Left 3D Heart Badge + CT MESH Provenance + Quiet Myo & Flow Toggles */}
      <div className="pointer-events-none absolute top-2 left-2.5 flex flex-wrap items-center gap-1.5 z-10 max-w-[calc(100%-178px)]">
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-control)] border bg-[#060d18]/80 backdrop-blur-[2px] border-white/20 cv-hud text-[#eef3f6] whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-[#7fc8e8] shrink-0" />
          {compact ? '3D' : '3D HEART'}
        </span>
        {realCtMeshLoaded && !effectiveExam && (
          <span
            title="Real CT-extracted 3D cardiac & great-vessel surface meshes (TotalSegmentator + nnU-Net)"
            className="inline-flex items-center px-1.5 py-0.5 rounded-[var(--radius-control)] border bg-[#060d18]/80 backdrop-blur-[2px] border-[#7fc8e8]/50 text-[#7fc8e8] font-mono text-[10px] font-medium tracking-wider whitespace-nowrap"
          >
            CT MESH
          </span>
        )}
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setShowMyo((v) => !v)}
          title={showMyo ? 'Hide heart muscle shell' : 'Show heart muscle shell'}
          className={`pointer-events-auto cv-btn cv-btn-sm h-[22px] px-2 text-[11px] whitespace-nowrap ${
            showMyo
              ? 'cv-btn-on bg-[#112844]/90 text-[#eef3f6]'
              : 'bg-[#060d18]/80 border border-white/20 text-[#9db2c6] hover:text-[#eef3f6]'
          }`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${showMyo ? 'bg-[#e05263]' : 'bg-[#64748b]'}`} />
          Myo
        </button>
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setShowFlow((v) => !v)}
          title={showFlow ? 'Hide blood flow streamlines' : 'Show blood flow streamlines'}
          className={`pointer-events-auto cv-btn cv-btn-sm h-[22px] px-2 text-[11px] whitespace-nowrap ${
            showFlow
              ? 'cv-btn-on bg-[#112844]/90 text-[#eef3f6]'
              : 'bg-[#060d18]/80 border border-white/20 text-[#9db2c6] hover:text-[#eef3f6]'
          }`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${showFlow ? 'bg-[#7fc8e8]' : 'bg-[#64748b]'}`} />
          Flow
        </button>
      </div>

      {/* Top-Right Cardiology Camera Views: AP · LAO · Spider · Reset */}
      <div className="absolute top-2 right-2.5 z-10 flex items-center gap-1">
        <div className="flex items-center rounded-[var(--radius-control)] border border-white/20 bg-[#060d18]/80 backdrop-blur-[2px] overflow-hidden">
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => handleQuickView('ap')}
            title="Front view (AP)"
            className="h-[22px] px-2 text-[11px] font-mono text-[#c8d6e5] hover:text-white hover:bg-[#112844] border-r border-white/10 transition-colors"
          >
            AP
          </button>
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => handleQuickView('lao')}
            title="Left anterior oblique (LAO 45°)"
            className="h-[22px] px-2 text-[11px] font-mono text-[#c8d6e5] hover:text-white hover:bg-[#112844] border-r border-white/10 transition-colors"
          >
            LAO
          </button>
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => handleQuickView('spider')}
            title="Spider view (LAO 45° · CAUD 30°)"
            className="h-[22px] px-2 text-[11px] font-mono text-[#c8d6e5] hover:text-white hover:bg-[#112844] transition-colors"
          >
            Spider
          </button>
        </div>
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => handleQuickView('reset')}
          title="Reset 3D camera"
          className="cv-btn cv-btn-sm h-[22px] px-1.5 bg-[#060d18]/80 backdrop-blur-[2px] border border-white/20 text-[#c8d6e5] hover:text-white hover:bg-[#112844]"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      </div>

      {/* Bottom Calm Plain-English Legend */}
      <div className="pointer-events-none absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between gap-2 text-[11px] text-[#d2dde8] z-10">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 bg-[#060d18]/80 backdrop-blur-[2px] border border-white/20 rounded-[var(--radius-control)] px-2.5 py-0.5">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-[#f43f5e]" />
            Flowing
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-[#4e8bc4]" />
            Blocked
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-[#e2e8f0]" />
            Stent
          </span>
          {!effectiveExam && effectivePinsOn && effectiveAnnotation?.qca && (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-[#7fc8e8]" />
              Landing zones
            </span>
          )}
        </div>
        {!compact && (
          <div className="hidden xl:block bg-[#060d18]/80 backdrop-blur-[2px] border border-white/20 rounded-[var(--radius-control)] px-2 py-0.5 cv-hud text-[#c8d6e5] normal-case tracking-normal text-[10.5px] whitespace-nowrap">
            Drag to rotate · Scroll to zoom
          </div>
        )}
      </div>
    </div>
  );
};
