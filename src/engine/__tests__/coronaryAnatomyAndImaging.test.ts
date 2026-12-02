import { describe, expect, it } from 'vitest';
import {
  ANATOMY_TEMPLATES,
  buildCoronaryGraph,
  CARDIAC_WORKING_VIEWS,
  getCardiacCases,
} from '../../data/cardiacCases';
import {
  ARCADE_SYNTAX_TO_SCCT,
  computeContrastBudgetMl,
  computeFujinoScore,
  computeJCtoScore,
  computeSyntaxIScore,
  deriveAccAhaClass,
  SCCT_SEGMENT_CATALOG,
  SCCT_SEGMENTS_LIST,
} from '../../data/scctSegments';
import {
  createInitialKinematics,
  stepCardiacKinematics,
} from '../cardiacKinematics';
import { renderIvusOctCrossSection } from '../intravascularImaging';
import {
  COROVIST_SEG_LABELS,
  decompressMaybeGzip,
  dequantizeSurfaceMeshPositions,
  runLocalBrowserAutoSegmentation,
} from '../realAnatomyAssets';
import {
  buildCoronaryGraphFromAngioTrace,
  buildCoronaryGraphFromCenterlinePoints,
  buildCoronaryGraphFromMprWaypoints,
  buildUpcomingCardiacCase,
  cloneCaseForRehearsal,
  deleteUpcomingCase,
  exportCasePackageJson,
  extractMprSlice,
  importCasePackageJson,
  loadUpcomingCases,
  parseDicomSeriesFiles,
  parseLegacyVtk,
  parseNiftiBuffer,
  parseObjText,
  parseStlBuffer,
  parseVtpPolyData,
  saveUpcomingCase,
} from '../realCaseImporters';
import {
  accumulateThoracicSkinDose,
  createInitialThoracicSkinDose,
  THORACIC_PSD_COLS,
  THORACIC_PSD_ROWS,
} from '../thoracicSkinDose';
import type {
  CardiacCArmAngles,
  CoronaryComplicationsState,
  CoronaryGraph,
  CoronaryLesionState,
  DeployedStentState,
  MacLabHemodynamics,
  WallBulgeContact,
} from '../../types/coronary';

function makeDummyHemo(hr = 72): MacLabHemodynamics {
  return {
    heartRateBpm: hr,
    systolicAo: 126,
    diastolicAo: 78,
    meanAo: 94,
    systolicPd: 124,
    diastolicPd: 76,
    meanPd: 92,
    spo2: 99,
    stElevationMm: 0,
    rhythm: 'sinus',
    pressureStatus: 'normal',
    pdPaResting: 0.98,
    ifrValue: 0.96,
    ffrValue: 0.92,
    pressureWireDistal: false,
    wireEqualized: true,
    hyperemiaActiveSec: 0,
    wfpActive: false,
    timiGrade: 3,
    mbgGrade: 3,
    ctfcFrames: 21,
    stripSamples: 200,
    ecgStrip: new Float32Array(200),
    aoStrip: new Float32Array(200),
    pdStrip: new Float32Array(200),
    wfpStrip: new Uint8Array(200),
    stripHead: 0,
    stripTimeSec: 0,
  };
}

function makeDummyComplications(): CoronaryComplicationsState {
  return {
    vasospasm: {
      active: false,
      severity: 0,
      segmentName: '',
      affectedNodeIds: [],
      ntgActiveSec: 0,
      ntgDosesMcg: 0,
    },
    noReflow: {
      active: false,
      severity: 0,
      adenosineActiveSec: 0,
    },
    perforation: {
      active: false,
      sealed: false,
      ellisGrade: 0,
      position: null,
      nodeId: null,
      segmentName: '',
      extravasationMl: 0,
      plumeIntensity: 0,
      tamponadeProgress: 0,
      hypotensionDeltaMmHg: 0,
    },
    ischemia: {
      active: false,
      balloonIschemiaSec: 0,
      stSurgeMm: 0,
    },
    ostialDissection: false,
  };
}

function measureNodeBeatExcursionMm(
  graph: CoronaryGraph,
  lesion: CoronaryLesionState,
  nodeId: string,
  breathHold = true
): number {
  const idx = graph.orderedNodeIds.indexOf(nodeId);
  expect(idx).toBeGreaterThanOrEqual(0);

  let kin = createInitialKinematics(graph, lesion, 72);
  kin = { ...kin, breathHoldActive: breathHold };

  const hemo = makeDummyHemo(72);
  const comp = makeDummyComplications();

  const samples: Array<[number, number, number]> = [];
  const steps = 60;
  const dt = 60 / 72 / steps;

  for (let s = 0; s <= steps; s++) {
    samples.push([
      kin.livePositions[idx * 3],
      kin.livePositions[idx * 3 + 1],
      kin.livePositions[idx * 3 + 2],
    ]);
    kin = stepCardiacKinematics(kin, graph, lesion, hemo, comp, [], null, dt);
  }

  let maxDist = 0;
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < samples.length; j++) {
      const d = Math.hypot(
        samples[i][0] - samples[j][0],
        samples[i][1] - samples[j][1],
        samples[i][2] - samples[j][2]
      );
      if (d > maxDist) maxDist = d;
    }
  }
  return maxDist;
}

describe('CoroVIST v2.0 Real Human Coronary Library (12 Cases) & 7 Templates', () => {
  it('defines all 6 standard working views and 7 real human anatomy templates', () => {
    expect(CARDIAC_WORKING_VIEWS).toHaveLength(6);
    const spider = CARDIAC_WORKING_VIEWS.find((v) => v.shortLabel === 'Spider');
    expect(spider).toBeDefined();
    expect(spider!.laoRaoDeg).toBe(45);
    expect(spider!.cranCaudDeg).toBe(-30);
    expect(spider!.doseMultiplier).toBeGreaterThanOrEqual(3.0);

    expect(ANATOMY_TEMPLATES).toHaveLength(7);
    const leftDomTpl = ANATOMY_TEMPLATES.find((t) => t.id === 'left_dom');
    expect(leftDomTpl?.treeKey).toBe('icx_312');
    expect(leftDomTpl?.dominance).toBe('left');
  });

  it('hydrates 13 connected acyclic real-human coronary cases with full SCCT/SYNTAX/Fujino/QCA/pin dossiers & 3 paired full-CT MPRs', () => {
    const cases = getCardiacCases();
    expect(cases).toHaveLength(13);

    const expectedIds = [
      'stemi_lad_prox',
      'cta-cardio-real-lad',
      'calcific_lad_mid',
      'stemi_rca_mid',
      'bifurcation_lad_d1',
      'borderline_lcx_ffr',
      'left-dom-lm-trifurcation',
      'codom-multivessel-lad',
      'calcific-rca-cto',
      'shepherds-crook-rca',
      'post-cabg-svg-pci',
      'kawasaki-giant-aneurysm',
      'vmr-normal-physiology',
    ];
    expect(cases.map((c) => c.id)).toEqual(expectedIds);

    const realCtCases = cases.filter((c) => c.hasRealCtMpr);
    expect(realCtCases.map((c) => c.id)).toEqual([
      'cta-cardio-real-lad',
      'post-cabg-svg-pci',
      'vmr-normal-physiology',
    ]);
    for (const rc of realCtCases) {
      expect(rc.ctMprUrl).toMatch(/^\.\/ct-volumes\/.+\.nii\.gz$/);
      expect(rc.ctMprLabel).toBeTruthy();
      expect(rc.ctSegMaskUrl).toMatch(/^\.\/ct-volumes\/.+\.seg\.gz$/);
      expect(rc.ctAnatomyMeshUrl).toMatch(/^\.\/ct-volumes\/.+_meshes\.json\.gz$/);
    }

    // All 13/13 built-in real human cases must reference a genuine CT-extracted 3D cardiac anatomy mesh
    for (const c of cases) {
      expect(c.ctAnatomyMeshUrl, `Missing ctAnatomyMeshUrl on ${c.id}`).toMatch(
        /^\.\/ct-volumes\/.+_meshes\.json\.gz$/
      );
    }

    for (const c of cases) {
      const g = c.graph;
      const nodeCount = g.orderedNodeIds.length;
      expect(nodeCount, `Node count out of range on ${c.id}`).toBeGreaterThanOrEqual(260);
      expect(nodeCount, `Node count too high on ${c.id}`).toBeLessThanOrEqual(410);
      expect(Object.keys(g.nodes).length).toBe(nodeCount);

      // Strict rooted acyclic tree & increasing arcLengthFromRoot
      const root = g.nodes[g.rootNodeId];
      expect(root).toBeDefined();
      expect(root.parentId).toBeNull();
      expect(g.nodes[g.aorticRootNodeId]).toBeDefined();
      expect(g.nodes[g.targetOstiumNodeId]).toBeDefined();
      expect(g.nodes[c.initialLesion.anchorNodeId]).toBeDefined();
      expect(c.initialLesion.coveredNodeIds.length).toBeGreaterThanOrEqual(4);
      expect(c.initialLesion.coveredNodeIds).toContain(c.initialLesion.anchorNodeId);

      // Complete v2 clinical annotations & provenance
      expect(c.provenance?.isRealHumanAnatomy).toBe(true);
      expect(c.patientProfile).toBeDefined();
      expect(c.patientProfile!.contrastBudgetMl).toBe(
        computeContrastBudgetMl(c.patientProfile!.egfrMlMin)
      );
      expect(c.lesionAnnotation).toBeDefined();
      expect(c.lesionAnnotation!.scctSegment).toBeGreaterThanOrEqual(1);
      expect(c.lesionAnnotation!.scctSegment).toBeLessThanOrEqual(18);
      expect(c.lesionAnnotation!.syntax.totalScore).toBeGreaterThan(0);
      expect(c.calloutPins && c.calloutPins.length).toBeGreaterThanOrEqual(2);
      for (const pin of c.calloutPins!) {
        expect(g.nodes[pin.nodeId], `Pin ${pin.id} references missing node on ${c.id}`).toBeDefined();
      }

      const seen = new Set<string>();
      for (const id of g.orderedNodeIds) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
        const node = g.nodes[id];
        expect(Number.isFinite(node.position.x)).toBe(true);
        expect(Number.isFinite(node.position.y)).toBe(true);
        expect(Number.isFinite(node.position.z)).toBe(true);
        expect(node.radius).toBeGreaterThanOrEqual(0.35);
        expect(node.curvature).toBeGreaterThanOrEqual(0);
        expect(node.apexFrac).toBeGreaterThanOrEqual(0);
        expect(node.apexFrac).toBeLessThanOrEqual(1);
        if (node.parentId) {
          const parent = g.nodes[node.parentId];
          expect(parent).toBeDefined();
          expect(seen.has(node.parentId)).toBe(true);
          expect(node.arcLengthFromRoot).toBeGreaterThan(parent.arcLengthFromRoot);
        }
      }
    }

    // Verify standout pathology features on real human VMR/ImageCAS-X cases
    const kawasaki = cases.find((c) => c.id === 'kawasaki-giant-aneurysm')!;
    const maxAneurysmDiameterMm =
      Math.max(
        ...kawasaki.graph.orderedNodeIds
          .filter((id) => kawasaki.graph.nodes[id].zone !== 'aorta_root')
          .map((id) => kawasaki.graph.nodes[id].radius)
      ) * 2;
    expect(maxAneurysmDiameterMm).toBeGreaterThanOrEqual(18.0);

    const cabg = cases.find((c) => c.id === 'post-cabg-svg-pci')!;
    expect(cabg.graph.targetOstiumNodeId).toBe('svg_0');
    expect(cabg.graph.orderedNodeIds.some((id) => id.startsWith('lima_'))).toBe(true);

    const cto = cases.find((c) => c.id === 'calcific-rca-cto')!;
    expect(cto.lesionAnnotation?.jCto?.totalScore).toBeGreaterThanOrEqual(3);

    const deferLcx = cases.find((c) => c.id === 'borderline_lcx_ffr')!;
    expect(deferLcx.shouldDeferPci).toBe(true);
    expect(deferLcx.graph.dominance).toBe('left');
    expect(deferLcx.graph.orderedNodeIds.some((id) => deferLcx.graph.nodes[id].scctSegment === 15)).toBe(true);
  });

  it('guarantees smooth multi-node real human aortic arch & C1 Bezier sinus transitions (< 55 deg max turn) across all 13 cases', () => {
    const cases = getCardiacCases();
    for (const c of cases) {
      const g = c.graph;
      const path: string[] = [];
      let cur: string | null = g.targetOstiumNodeId;
      while (cur) {
        path.push(cur);
        cur = g.nodes[cur]?.parentId ?? null;
      }
      path.reverse();
      const firstChild = g.nodes[g.targetOstiumNodeId]?.childrenIds[0];
      if (firstChild) path.push(firstChild);

      // Multi-node real VMR 0075 arch + C1 sinus sweep (replaces old angular 3-node stub!)
      expect(path.length, `Short arch path on ${c.id}`).toBeGreaterThanOrEqual(32);

      let maxTurnDeg = 0;
      for (let i = 1; i < path.length - 1; i++) {
        const a = g.nodes[path[i - 1]].position;
        const b = g.nodes[path[i]].position;
        const d = g.nodes[path[i + 1]].position;
        const ux = b.x - a.x,
          uy = b.y - a.y,
          uz = b.z - a.z;
        const vx = d.x - b.x,
          vy = d.y - b.y,
          vz = d.z - b.z;
        const lu = Math.hypot(ux, uy, uz);
        const lv = Math.hypot(vx, vy, vz);
        if (lu > 1e-4 && lv > 1e-4) {
          const cosA = Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (lu * lv)));
          const deg = (Math.acos(cosA) * 180) / Math.PI;
          if (deg > maxTurnDeg) maxTurnDeg = deg;
        }
      }
      expect(maxTurnDeg, `Sharp kink ${maxTurnDeg.toFixed(1)}° on ${c.id}`).toBeLessThan(55);
    }
  });

  it('verifies real human full-thorax DRR (RG8) and all 3 bundled real Cardiac CTA .nii.gz MPR volumes', async () => {
    const fsMod = (await import(/* @vite-ignore */ 'node:' + 'fs')) as {
      readFileSync(p: string): Uint8Array;
      readFileSync(p: string, enc: string): string;
    };

    // 1. Primary Real-CT Full-Thorax GPU DRR volume (3D Slicer CT-chest)
    const meta = JSON.parse(
      fsMod.readFileSync('public/ct-volumes/thorax_drr_real.json', 'utf8')
    ) as { dims: [number, number, number]; minMm: number[]; maxMm: number[]; format: string };
    expect(meta.dims).toEqual([144, 128, 128]);
    expect(meta.format).toBe('rg8');

    const gzBytes = fsMod.readFileSync('public/ct-volumes/thorax_drr_real.rg8.gz');
    const gzAb = new Uint8Array(gzBytes).buffer;
    const ds = new DecompressionStream('gzip');
    const rawAb = await new Response(new Response(gzAb).body!.pipeThrough(ds)).arrayBuffer();
    const rg8 = new Uint8Array(rawAb);
    expect(rg8.byteLength).toBe(144 * 128 * 128 * 2);

    let softNonZero = 0;
    let boneNonZero = 0;
    for (let i = 0; i < rg8.length; i += 2) {
      if (rg8[i] > 40) softNonZero++;
      if (rg8[i + 1] > 20) boneNonZero++;
    }
    expect(softNonZero).toBeGreaterThan(200_000);
    expect(boneNonZero).toBeGreaterThan(20_000);

    // 2. All 3 real full-volume Cardiac CTA .nii.gz files parse cleanly into 96x96x72 MPR volumes
    const mprPaths = [
      'public/ct-volumes/cta_cardio_real.nii.gz',
      'public/ct-volumes/vmr_0066_coro_cta.nii.gz',
      'public/ct-volumes/vmr_0076_cabg_cta.nii.gz',
    ];
    for (const p of mprPaths) {
      const bytes = fsMod.readFileSync(p);
      const ab = new Uint8Array(bytes).buffer;
      const vol = await parseNiftiBuffer(ab, p);
      expect(vol.dims).toEqual([96, 96, 72]);
      let minHu = 9999;
      let maxHu = -9999;
      for (let i = 0; i < vol.data.length; i++) {
        if (vol.data[i] < minHu) minHu = vol.data[i];
        if (vol.data[i] > maxHu) maxHu = vol.data[i];
      }
      expect(minHu).toBeLessThanOrEqual(-900);
      expect(maxHu).toBeGreaterThanOrEqual(900);
      const slice = extractMprSlice(vol, 'axial', 36, 800, 250);
      expect(slice.rgba.length).toBe(96 * 96 * 4);
    }
  });

  it('verifies all 3 real AI segmentation masks (.seg.gz), all 3 real CT 3D anatomy meshes (_meshes.json.gz) & local browser auto-segmentation', async () => {
    expect(COROVIST_SEG_LABELS).toHaveLength(8);
    expect(COROVIST_SEG_LABELS.map((l) => l.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    const fsMod = (await import(/* @vite-ignore */ 'node:' + 'fs')) as {
      readFileSync(p: string): Uint8Array;
    };

    // 1. All 3 real GPU AI segmentation masks (.seg.gz) decompress cleanly to 96*96*72 = 663,552 bytes
    const segSpecs = [
      { path: 'public/ct-volumes/cta_cardio_real.seg.gz', requireRca: false },
      { path: 'public/ct-volumes/vmr_0066_coro_cta.seg.gz', requireRca: true },
      { path: 'public/ct-volumes/vmr_0076_cabg_cta.seg.gz', requireRca: true },
    ];
    for (const spec of segSpecs) {
      const rawGz = new Uint8Array(fsMod.readFileSync(spec.path));
      const mask = await decompressMaybeGzip(rawGz);
      expect(mask.byteLength).toBe(96 * 96 * 72);

      const counts = new Int32Array(9);
      for (let i = 0; i < mask.length; i++) {
        if (mask[i] <= 8) counts[mask[i]]++;
      }
      expect(counts[1], `Missing myocardium(1) in ${spec.path}`).toBeGreaterThan(2000);
      expect(counts[2], `Missing bloodPool(2) in ${spec.path}`).toBeGreaterThan(2000);
      expect(counts[3], `Missing aorta(3) in ${spec.path}`).toBeGreaterThan(1000);
      expect(counts[6], `Missing lca(6) in ${spec.path}`).toBeGreaterThan(50);
      if (spec.requireRca) {
        expect(counts[7], `Missing rca(7) in ${spec.path}`).toBeGreaterThan(50);
      }
    }

    // 2. All 3 real CT-extracted 3D cardiac anatomy mesh packages (_meshes.json.gz)
    const meshPaths = [
      'public/ct-volumes/cta_cardio_meshes.json.gz',
      'public/ct-volumes/vmr_0066_meshes.json.gz',
      'public/ct-volumes/vmr_0076_meshes.json.gz',
    ];
    for (const mp of meshPaths) {
      const rawGz = new Uint8Array(fsMod.readFileSync(mp));
      const plain = await decompressMaybeGzip(rawGz);
      const parsed = JSON.parse(new TextDecoder('utf-8').decode(plain)) as {
        schemaVersion: string;
        parts: Record<
          string,
          { scale: number; vCount: number; tCount: number; positions: number[]; indices: number[] }
        >;
      };
      expect(parsed.schemaVersion).toBe('corovist.meshes.v1');
      for (const partKey of ['heart', 'bloodPool', 'aorta', 'pulmonary', 'venaCava']) {
        const part = parsed.parts[partKey];
        expect(part, `Missing mesh part ${partKey} in ${mp}`).toBeDefined();
        expect(part.vCount).toBeGreaterThan(100);
        expect(part.tCount).toBeGreaterThan(200);
      }

      // Verify realistic human cardiac dimensions (> 80 mm and < 240 mm span in LPS mm)
      const heartPos = dequantizeSurfaceMeshPositions(parsed.parts.heart);
      let minX = Infinity,
        maxX = -Infinity,
        minY = Infinity,
        maxY = -Infinity,
        minZ = Infinity,
        maxZ = -Infinity;
      for (let i = 0; i < heartPos.length; i += 3) {
        const x = heartPos[i],
          y = heartPos[i + 1],
          z = heartPos[i + 2];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      const cardiacSpanMm = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
      expect(cardiacSpanMm, `Unrealistic cardiac span ${cardiacSpanMm} mm in ${mp}`).toBeGreaterThan(80);
      expect(cardiacSpanMm, `Unrealistic cardiac span ${cardiacSpanMm} mm in ${mp}`).toBeLessThan(240);
    }

    // 3. Zero-upload browser-local auto-segmentation on real cta_cardio_real.nii.gz
    const ctaBytes = fsMod.readFileSync('public/ct-volumes/cta_cardio_real.nii.gz');
    const ctaVol = await parseNiftiBuffer(new Uint8Array(ctaBytes).buffer, 'cta_cardio_real.nii.gz');
    const t0 = performance.now();
    const localSeg = runLocalBrowserAutoSegmentation(ctaVol, 'LCA');
    const elapsedMs = performance.now() - t0;

    expect(localSeg.segMask.byteLength).toBe(96 * 96 * 72);
    expect(localSeg.stats.heartVoxels).toBeGreaterThan(5000);
    expect(localSeg.stats.aortaVoxels).toBeGreaterThan(500);
    expect(localSeg.waypointsMm.length).toBeGreaterThanOrEqual(4);
    expect(elapsedMs).toBeLessThan(1200);

    const localCounts = new Int32Array(9);
    for (let i = 0; i < localSeg.segMask.length; i++) {
      if (localSeg.segMask[i] <= 8) localCounts[localSeg.segMask[i]]++;
    }
    expect(localCounts[1]).toBeGreaterThan(1000); // Myocardium
    expect(localCounts[2]).toBeGreaterThan(1000); // Blood Pool
    expect(localCounts[3]).toBeGreaterThan(500); // Aorta
  });
});

describe('SCCT 18-Segment Catalog & Deterministic Clinical Calculators', () => {
  it('validates SCCT 1-18 catalog, dominance weights, ARCADE aliases, SYNTAX I, Fujino, J-CTO & ACC/AHA', () => {
    expect(SCCT_SEGMENTS_LIST).toHaveLength(18);
    expect(SCCT_SEGMENT_CATALOG[5].rightDomWeight).toBe(5.0);
    expect(SCCT_SEGMENT_CATALOG[5].leftDomWeight).toBe(6.0);
    expect(SCCT_SEGMENT_CATALOG[16].abbr).toBe('R-PLB');
    expect(SCCT_SEGMENT_CATALOG[17].abbr).toBe('RI');
    expect(SCCT_SEGMENT_CATALOG[18].abbr).toBe('L-PLB');
    expect(ARCADE_SYNTAX_TO_SCCT['12a']).toBe(12);
    expect(ARCADE_SYNTAX_TO_SCCT['16a']).toBe(16);

    // Sianos (2005) Left-Dominant LM bifurcation + angle < 70 + heavy calcium
    const syntaxLm = computeSyntaxIScore({
      scctSegment: 5,
      dominance: 'left',
      stenosisPct: 85,
      lengthMm: 16,
      calcificationArcDeg: 220,
      thrombusBurden: 0.1,
      medinaClass: '1,1,1',
      bifurcationAngleDeg: 58,
    });
    // Base: 6.0 * 2 = 12 + Medina 1,1,1 (+2) + angle <70 (+1) + ostial (+1) + calc (+2) = 18
    expect(syntaxLm.baseSegmentScore).toBe(12);
    expect(syntaxLm.totalScore).toBe(18);

    // Fujino OCT Calcium "Rule of 5s"
    expect(computeFujinoScore(270, 0.85, 14)).toBe(4);
    expect(computeFujinoScore(90, 0.4, 4)).toBe(0);

    // J-CTO score
    const jcto = computeJCtoScore({
      bluntStump: true,
      calcification: true,
      bendGe45Deg: false,
      lengthGe15Mm: true,
    });
    expect(jcto.totalScore).toBe(3);
    expect(jcto.difficulty).toBe('Very Hard');

    // ACC/AHA class & 3x eGFR renal contrast budget
    expect(deriveAccAhaClass({ lengthMm: 24, stenosisPct: 85, calcificationArcDeg: 90, thrombusBurden: 0 })).toBe('C');
    expect(deriveAccAhaClass({ lengthMm: 8, stenosisPct: 70, calcificationArcDeg: 30, thrombusBurden: 0 })).toBe('A');
    expect(computeContrastBudgetMl(52)).toBe(156);
    expect(computeContrastBudgetMl(15)).toBe(60);
  });
});

describe('4D Beating-Heart & Respiratory Kinematics on Real Human Anatomy', () => {
  it('calibrates cardiac excursions so RCA > LCx > LAD > LMCA within published clinical ranges', () => {
    const calcCase = getCardiacCases().find((c) => c.id === 'calcific_lad_mid')!;
    const g = calcCase.graph;
    const lesion = calcCase.initialLesion;

    const midRcaId = g.orderedNodeIds.find((id) => g.nodes[id].zone === 'rca_mid' && id.startsWith('rca_'))!;
    const midLcxId = g.orderedNodeIds.find((id) => id.startsWith('lcx_') && g.nodes[id].arcLengthFromRoot > 95)!;
    const midLadId = g.orderedNodeIds.find((id) => g.nodes[id].zone === 'lad_mid' && id.startsWith('lad_'))!;
    const lmcaId = g.orderedNodeIds.find((id) => g.nodes[id].zone === 'lmca')!;

    const excRca = measureNodeBeatExcursionMm(g, lesion, midRcaId, true);
    const excLcx = measureNodeBeatExcursionMm(g, lesion, midLcxId, true);
    const excLad = measureNodeBeatExcursionMm(g, lesion, midLadId, true);
    const excLmca = measureNodeBeatExcursionMm(g, lesion, lmcaId, true);

    expect(excRca).toBeGreaterThanOrEqual(8.5);
    expect(excRca).toBeLessThanOrEqual(14.5);
    expect(excLcx).toBeGreaterThanOrEqual(6.0);
    expect(excLcx).toBeLessThanOrEqual(11.5);
    expect(excLad).toBeGreaterThanOrEqual(4.5);
    expect(excLad).toBeLessThanOrEqual(9.0);
    expect(excLmca).toBeGreaterThanOrEqual(1.6);
    expect(excLmca).toBeLessThanOrEqual(4.0);

    expect(excRca).toBeGreaterThan(excLad);
    expect(excLad).toBeGreaterThan(excLmca);
  });

  it('exhibits regional akinesia in anterior STEMI and strictly freezes respiratory drift on breath-hold', () => {
    const cases = getCardiacCases();
    const healthyCase = cases.find((c) => c.id === 'calcific_lad_mid')!;
    const stemiCase = cases.find((c) => c.id === 'stemi_lad_prox')!;

    const healthyLadId = healthyCase.graph.orderedNodeIds.find((id) => healthyCase.graph.nodes[id].zone === 'lad_dist')!;
    const stemiLadId = stemiCase.graph.orderedNodeIds.find((id) => stemiCase.graph.nodes[id].zone === 'lad_dist')!;

    const healthyExc = measureNodeBeatExcursionMm(healthyCase.graph, healthyCase.initialLesion, healthyLadId, true);
    const stemiExc = measureNodeBeatExcursionMm(stemiCase.graph, stemiCase.initialLesion, stemiLadId, true);
    expect(stemiExc).toBeLessThan(healthyExc * 0.55);

    const g = healthyCase.graph;
    const lesion = healthyCase.initialLesion;
    const idx = g.orderedNodeIds.indexOf(healthyLadId);
    const hemo = makeDummyHemo(60);
    const comp = makeDummyComplications();

    let freeKin = createInitialKinematics(g, lesion, 60);
    const startZFree = freeKin.livePositions[idx * 3 + 2];
    for (let i = 0; i < 40; i++) {
      freeKin = stepCardiacKinematics(freeKin, g, lesion, hemo, comp, [], null, 0.05);
    }
    expect(startZFree - freeKin.livePositions[idx * 3 + 2]).toBeGreaterThan(6.5);

    let holdKin = createInitialKinematics(g, lesion, 60);
    holdKin = { ...holdKin, breathHoldActive: true };
    const startZHold = holdKin.livePositions[idx * 3 + 2];
    for (let i = 0; i < 40; i++) {
      holdKin = stepCardiacKinematics(holdKin, g, lesion, hemo, comp, [], null, 0.05);
    }
    expect(holdKin.respPhase).toBe(0);
    expect(Math.abs(holdKin.livePositions[idx * 3 + 2] - startZHold)).toBeLessThan(0.05);
  });

  it('updates liveRadii with stenosis, stent expansion, vasospasm, wallContacts, and Kim diastolic flow', () => {
    const stemi = getCardiacCases().find((c) => c.id === 'stemi_lad_prox')!;
    const g = stemi.graph;
    const anchorIdx = g.orderedNodeIds.indexOf(stemi.initialLesion.anchorNodeId);
    const hemo = makeDummyHemo(72);
    const comp = makeDummyComplications();

    const kinOccluded = createInitialKinematics(g, stemi.initialLesion, 72);
    expect(kinOccluded.liveRadii[anchorIdx]).toBeLessThan(0.2);

    const stentedLesion: CoronaryLesionState = {
      ...stemi.initialLesion,
      percentDiameterStenosis: 8,
      stented: true,
      stentExpansionPct: 92,
      postDilated: true,
    };
    const contact: WallBulgeContact = {
      position: { ...g.nodes[stemi.initialLesion.anchorNodeId].position },
      normal: { x: 1, y: 0, z: 0 },
      bulgeMm: 0.65,
      radiusOfInfluenceMm: 6.0,
      strain: 0.72,
      nodeId: stemi.initialLesion.anchorNodeId,
      deviceId: 'wire',
    };

    const kinStented = stepCardiacKinematics(kinOccluded, g, stentedLesion, hemo, comp, [contact], null, 0.016);
    expect(kinStented.liveRadii[anchorIdx]).toBeGreaterThan(1.45);
    expect(kinStented.maxWallBulgeMm).toBeCloseTo(0.65, 2);
    expect(kinStented.wallStrain[anchorIdx]).toBeGreaterThan(0.4);

    const spasmComp: CoronaryComplicationsState = {
      ...comp,
      vasospasm: {
        ...comp.vasospasm,
        active: true,
        severity: 0.55,
        affectedNodeIds: [stemi.initialLesion.anchorNodeId],
      },
    };
    const kinSpasm = stepCardiacKinematics(kinStented, g, stentedLesion, hemo, spasmComp, [], null, 0.016);
    expect(kinSpasm.liveRadii[anchorIdx]).toBeLessThan(kinStented.liveRadii[anchorIdx] * 0.55);

    const lcaSys = stepCardiacKinematics({ ...kinOccluded, cardiacPhase: 0.17 }, g, stentedLesion, hemo, comp, [], null, 0.001);
    const lcaDia = stepCardiacKinematics({ ...kinOccluded, cardiacPhase: 0.55 }, g, stentedLesion, hemo, comp, [], null, 0.001);
    expect(lcaDia.coronaryFlowFactor).toBeGreaterThan(1.4);
    expect(lcaDia.coronaryFlowFactor).toBeGreaterThan(lcaSys.coronaryFlowFactor * 3.0);

    const rcaGraph = buildCoronaryGraph('RCA', 'standard');
    const rcaSys = stepCardiacKinematics(
      { ...createInitialKinematics(rcaGraph, stentedLesion, 72), cardiacPhase: 0.17 },
      rcaGraph,
      stentedLesion,
      hemo,
      comp,
      [],
      null,
      0.001
    );
    expect(rcaSys.coronaryFlowFactor).toBeGreaterThan(0.65);
  });
});

describe('40 MHz IVUS & 1310 nm OCT Polar Cross-Section Renderer', () => {
  it('renders crisp 224x224 IVUS and OCT frames with contrast flush gating & stent expansion metrics', () => {
    const calcCase = getCardiacCases().find((c) => c.id === 'calcific_lad_mid')!;
    const lesion = calcCase.initialLesion;

    const ivusPre = renderIvusOctCrossSection('ivus', lesion, null, 0.5, 0);
    expect(ivusPre.width).toBe(224);
    expect(ivusPre.height).toBe(224);
    expect(ivusPre.rgba.length).toBe(224 * 224 * 4);
    expect(ivusPre.bloodCleared).toBe(true);
    expect(ivusPre.calciumArcDeg).toBe(270);

    const octUnflushed = renderIvusOctCrossSection('oct', lesion, null, 0.5, 0);
    const octFlushed = renderIvusOctCrossSection('oct', lesion, null, 0.5, 2.5);
    expect(octUnflushed.bloodCleared).toBe(false);
    expect(octFlushed.bloodCleared).toBe(true);

    const sampleLuma = (rgba: Uint8ClampedArray, px: number, py: number) => {
      const o = (py * 224 + px) * 4;
      return rgba[o] * 0.3 + rgba[o + 1] * 0.59 + rgba[o + 2] * 0.11;
    };
    expect(sampleLuma(octFlushed.rgba, 112 + 18, 112)).toBeGreaterThan(
      sampleLuma(octUnflushed.rgba, 112 + 18, 112) * 3
    );

    const stentPreNc: DeployedStentState = {
      present: true,
      modelName: '3.0x22 mm DES',
      centerArcMm: lesion.centerArcMm,
      nodeIds: lesion.coveredNodeIds,
      nominalDiameterMm: 3.0,
      lengthMm: 22,
      currentDiameterMm: 2.48,
      expansionPct: 68,
      malappositionMm: 0.34,
      calciumFractured: false,
      curvePoints: [],
    };
    const stentPostNc: DeployedStentState = {
      ...stentPreNc,
      currentDiameterMm: 2.91,
      expansionPct: 94,
      malappositionMm: 0.04,
      calciumFractured: true,
    };
    const octPreNc = renderIvusOctCrossSection('oct', lesion, stentPreNc, 0.5, 2.0);
    const octPostNc = renderIvusOctCrossSection('oct', lesion, stentPostNc, 0.5, 2.0);
    expect(octPostNc.expansionPct).toBeGreaterThan(octPreNc.expansionPct);
    expect(octPostNc.malappositionMm).toBeLessThan(octPreNc.malappositionMm);
  });
});

describe('Thoracic Peak Skin Dose & ALARA Radiation Tracker', () => {
  const spiderView: CardiacCArmAngles = {
    laoRaoDeg: 45,
    cranCaudDeg: -30,
    fovCm: 18,
    panX: 0,
    panY: 0,
    collimationX: 0.05,
    collimationY: 0.05,
  };
  const raoCaudView: CardiacCArmAngles = {
    laoRaoDeg: -30,
    cranCaudDeg: -20,
    fovCm: 18,
    panX: 0,
    panY: 0,
    collimationX: 0.05,
    collimationY: 0.05,
  };

  it('enforces >2.5x Spider vs RAO Caudal skin dose ratio and triggers ALARA at 1000/2000 mGy', () => {
    const init = createInitialThoracicSkinDose();
    expect(init.cols).toBe(THORACIC_PSD_COLS);
    expect(init.rows).toBe(THORACIC_PSD_ROWS);

    let spiderDose = init;
    let raoDose = init;
    for (let i = 0; i < 10; i++) {
      spiderDose = accumulateThoracicSkinDose(spiderDose, spiderView, 1.0, false, true);
      raoDose = accumulateThoracicSkinDose(raoDose, raoCaudView, 1.0, false, true);
    }
    expect(spiderDose.peakSkinDoseMgy / raoDose.peakSkinDoseMgy).toBeGreaterThan(2.5);

    let dose = init;
    for (let i = 0; i < 400 && dose.peakSkinDoseMgy < 1000; i++) {
      dose = accumulateThoracicSkinDose(dose, spiderView, 1.0, false, true);
    }
    expect(dose.alaraAdvice).toContain('ALARA Advisory');

    for (let i = 0; i < 400 && dose.peakSkinDoseMgy < 2000; i++) {
      dose = accumulateThoracicSkinDose(dose, spiderView, 1.0, false, true);
    }
    expect(dose.alaraAdvice).toContain('ALARA Alert');
  });
});

describe('Client-Side Patient Scan Importers, QCA Unprojector & 60s Rehearsal Builder', () => {
  it('parses VTP, legacy VTK (with cm->mm & RAS->LPS normalization), STL, and OBJ into valid CoronaryGraphs', () => {
    const sampleVtp = `<?xml version="1.0"?>
<VTKFile type="PolyData" version="0.1">
  <PolyData>
    <Piece NumberOfPoints="5" NumberOfLines="1">
      <PointData Scalars="MaximumInscribedSphereRadius">
        <DataArray type="Float32" Name="MaximumInscribedSphereRadius" format="ascii">1.8 1.6 1.5 1.3 1.1</DataArray>
      </PointData>
      <Points>
        <DataArray type="Float32" NumberOfComponents="3" format="ascii">
          14 6 14  22 -5 4  30 -18 -10  36 -30 -26  42 -38 -45
        </DataArray>
      </Points>
      <Lines>
        <DataArray type="Int32" Name="connectivity" format="ascii">0 1 2 3 4</DataArray>
        <DataArray type="Int32" Name="offsets" format="ascii">5</DataArray>
      </Lines>
    </Piece>
  </PolyData>
</VTKFile>`;

    const parsedVtp = parseVtpPolyData(sampleVtp);
    expect(parsedVtp.points).toHaveLength(5);
    expect(parsedVtp.detectedUnit).toBe('mm');
    expect(parsedVtp.radiiMm[0]).toBeCloseTo(1.8, 2);
    const vtpGraph = buildCoronaryGraphFromCenterlinePoints(parsedVtp, { targetSystem: 'LCA' });
    expect(vtpGraph.orderedNodeIds.length).toBeGreaterThan(25);
    expect(vtpGraph.nodes[vtpGraph.targetOstiumNodeId]).toBeDefined();

    // Legacy VTK in SimVascular cm (span < 30 -> auto cm -> mm!)
    const cmVtk = `# vtk DataFile Version 3.0
VMR cm test
ASCII
DATASET POLYDATA
POINTS 4 float
-1.4 -0.6 1.4
-2.4 0.8 0.2
-3.2 2.2 -1.4
-4.0 3.6 -3.8
LINES 1 5
4 0 1 2 3
POINT_DATA 4
SCALARS Radius float 1
LOOKUP_TABLE default
0.18 0.16 0.14 0.12
`;
    const parsedVtk = parseLegacyVtk(cmVtk);
    expect(parsedVtk.detectedUnit).toBe('cm');
    expect(parsedVtk.detectedOrientation).toBe('ras');
    const vtkGraph = buildCoronaryGraphFromCenterlinePoints(parsedVtk, { targetSystem: 'LCA' });
    expect(vtkGraph.orderedNodeIds.length).toBeGreaterThan(20);

    // ASCII STL + OBJ smoke tests
    const stlText = `solid tube
facet normal 0 0 1
 outer loop
  vertex 14 6 14
  vertex 20 -6 0
  vertex 32 -24 -30
 endloop
endfacet
endsolid tube`;
    const stlBuf = new TextEncoder().encode(stlText).buffer;
    const parsedStl = parseStlBuffer(stlBuf);
    expect(parsedStl.points.length).toBeGreaterThanOrEqual(2);

    const objText = `v 14 6 14\nv 22 -8 2\nv 34 -24 -20\nv 40 -36 -42\nl 1 2 3 4\n`;
    const parsedObj = parseObjText(objText);
    expect(parsedObj.polylines).toHaveLength(1);
    expect(parsedObj.points).toHaveLength(4);
  });

  it('parses NIfTI-1 (.nii & .nii.gz), multi-slice DICOM, extracts 3-plane MPR, and traces 3D vessel', async () => {
    // Build minimal valid 16x16x12 int16 NIfTI-1 buffer with bright vessel + calcium voxels
    const nx = 16,
      ny = 16,
      nz = 12;
    const rawBuf = new ArrayBuffer(352 + nx * ny * nz * 2);
    const dv = new DataView(rawBuf);
    dv.setInt32(0, 348, true);
    dv.setInt16(40, 3, true);
    dv.setInt16(42, nx, true);
    dv.setInt16(44, ny, true);
    dv.setInt16(46, nz, true);
    dv.setInt16(70, 4, true); // int16
    dv.setInt16(72, 16, true);
    dv.setFloat32(80, 2.0, true);
    dv.setFloat32(84, 2.0, true);
    dv.setFloat32(88, 2.5, true);
    dv.setFloat32(108, 352, true);
    dv.setFloat32(112, 1.0, true);
    dv.setInt16(254, 1, true);
    dv.setFloat32(292, -16, true);
    dv.setFloat32(308, -16, true);
    dv.setFloat32(324, -15, true);

    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const idx = i + j * nx + k * nx * ny;
          const isVessel = Math.abs(i - 8) <= 1 && Math.abs(j - 8) <= 1;
          const hu = isVessel ? (k === 6 ? 720 : 390) : 50;
          dv.setInt16(352 + idx * 2, hu, true);
        }
      }
    }

    // Test uncompressed .nii AND native CompressionStream gzipped .nii.gz
    const volUncomp = await parseNiftiBuffer(rawBuf, 'test_cta.nii');
    expect(volUncomp.dims).toEqual([16, 16, 12]);
    expect(volUncomp.data.length).toBe(16 * 16 * 12);

    if (typeof CompressionStream !== 'undefined') {
      const cs = new CompressionStream('gzip');
      const gzBuf = await new Response(new Response(rawBuf).body!.pipeThrough(cs)).arrayBuffer();
      const volGz = await parseNiftiBuffer(gzBuf, 'test_cta.nii.gz');
      expect(volGz.dims).toEqual([16, 16, 12]);
      expect(volGz.data[8 + 8 * 16 + 6 * 256]).toBe(720);
    }

    const axial = extractMprSlice(volUncomp, 'axial', 6, 800, 250);
    const coronal = extractMprSlice(volUncomp, 'coronal', 8, 800, 250);
    const sagittal = extractMprSlice(volUncomp, 'sagittal', 8, 800, 250);
    expect(axial.rgba.length).toBe(16 * 16 * 4);
    expect(coronal.rgba.length).toBe(16 * 12 * 4);
    expect(sagittal.rgba.length).toBe(16 * 12 * 4);

    const traced = buildCoronaryGraphFromMprWaypoints(
      volUncomp,
      [
        { x: 0, y: 0, z: 10 },
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: -12 },
      ],
      'LCA'
    );
    expect(traced.graph.orderedNodeIds.length).toBeGreaterThan(15);
    expect(traced.estimatedCalciumArcDeg).toBeGreaterThanOrEqual(90);

    // Pure-TS minimal 2-slice Explicit VR Little-Endian DICOM parser test
    const makeMinDicom = (zLoc: number): ArrayBuffer => {
      const chunks: number[] = [];
      for (let k = 0; k < 128; k++) chunks.push(0);
      chunks.push(68, 73, 67, 77); // 'DICM'
      const pushU16 = (v: number) => chunks.push(v & 0xff, (v >> 8) & 0xff);
      const pushStrTag = (g: number, e: number, vr: string, val: string) => {
        const padded = val.length % 2 === 1 ? val + ' ' : val;
        pushU16(g);
        pushU16(e);
        chunks.push(vr.charCodeAt(0), vr.charCodeAt(1));
        pushU16(padded.length);
        for (let i = 0; i < padded.length; i++) chunks.push(padded.charCodeAt(i));
      };
      const pushUsTag = (g: number, e: number, val: number) => {
        pushU16(g);
        pushU16(e);
        chunks.push(85, 83); // 'US'
        pushU16(2);
        pushU16(val);
      };
      pushUsTag(0x0028, 0x0010, 8); // Rows
      pushUsTag(0x0028, 0x0011, 8); // Cols
      pushUsTag(0x0028, 0x0100, 16); // BitsAllocated
      pushStrTag(0x0028, 0x0030, 'DS', '1.5\\1.5');
      pushStrTag(0x0020, 0x0032, 'DS', `0\\0\\${zLoc}`);
      pushStrTag(0x0028, 0x1052, 'DS', '-1024');
      pushStrTag(0x0028, 0x1053, 'DS', '1');
      // PixelData (7FE0,0010) OW long VR
      pushU16(0x7fe0);
      pushU16(0x0010);
      chunks.push(79, 87, 0, 0); // 'OW' + 2 reserved
      const pxBytes = 8 * 8 * 2;
      chunks.push(pxBytes & 0xff, (pxBytes >> 8) & 0xff, 0, 0);
      for (let p = 0; p < 64; p++) pushU16(1400); // 1400 - 1024 = +376 HU
      return new Uint8Array(chunks).buffer;
    };
    const dcmVol = await parseDicomSeriesFiles([
      { name: 'slice2.dcm', buffer: makeMinDicom(5.0) },
      { name: 'slice1.dcm', buffer: makeMinDicom(2.5) },
    ]);
    expect(dcmVol.dims).toEqual([8, 8, 2]);
    expect(dcmVol.spacingMm[2]).toBeCloseTo(2.5, 2);
    expect(dcmVol.data[0]).toBe(376);
  });

  it('unprojects 2D diagnostic angiogram 6F caliper trace & round-trips 60s builder + .corovist.json + storage', () => {
    // 2D Angio trace with 6F guide (2.0 mm over 10 px => 0.20 mm/px)
    const angio = buildCoronaryGraphFromAngioTrace({
      imageWidth: 512,
      imageHeight: 512,
      caliperPx: [
        { x: 100, y: 100 },
        { x: 110, y: 100 },
      ],
      catheterFrench: 6,
      laoRaoDeg: -30,
      cranCaudDeg: 25,
      vesselPointsPx: [
        { x: 180, y: 120 },
        { x: 215, y: 165 },
        { x: 255, y: 215 },
        { x: 295, y: 270 },
        { x: 330, y: 330 },
        { x: 360, y: 390 },
      ],
      sideBranchPointsPx: [
        { x: 255, y: 215 },
        { x: 315, y: 220 },
        { x: 365, y: 245 },
      ],
      lesionStartIdx: 2,
      lesionEndIdx: 3,
      stenosisPct: 84,
      targetSystem: 'LCA',
    });
    expect(angio.mmPerPx).toBeCloseTo(0.2, 3);
    expect(angio.lesionLengthMm).toBeGreaterThan(8);
    expect(angio.graph.nodes[angio.lesionAnchorNodeId]).toBeDefined();

    // 60-Second Upcoming Case Builder + Clone & Modify + .corovist.json round-trip
    const built = buildUpcomingCardiacCase({
      caseCode: 'THU-0830-LAD',
      templateId: 'left_dom',
      patientAge: 68,
      patientSex: 'M',
      accessRoute: 'Right Radial (6F)',
      baselineHrBpm: 74,
      baselineBpSys: 132,
      baselineBpDia: 78,
      lvefPct: 52,
      egfrMlMin: 48,
      scctSegment: 7,
      morphology: 'calcific_nodule',
      stenosisPct: 85,
      lengthMm: 22,
      rvdMm: 3.1,
      calcificationArcDeg: 240,
      calcificationThicknessMm: 0.8,
      thrombusBurden: 0.1,
      isBifurcation: true,
      medinaClass: '1,1,0',
      bifurcationAngleDeg: 58,
      scheduledAtLabel: 'Tomorrow 08:30 · Room 2',
      operatorNotes: 'Predil 2.5 NC, check IVUS MSA >80%',
    });

    expect(built.isUpcomingCase).toBe(true);
    expect(built.patientProfile?.contrastBudgetMl).toBe(144);
    expect(built.lesionAnnotation?.fujinoCalciumScore).toBe(4);
    expect(built.lesionAnnotation?.accAhaClass).toBe('C');
    expect(built.calloutPins!.length).toBeGreaterThanOrEqual(3);

    const clonedDraft = cloneCaseForRehearsal(
      getCardiacCases().find((c) => c.id === 'calcific_lad_mid')!
    );
    expect(clonedDraft.clonedFromCaseId).toBe('calcific_lad_mid');
    expect(clonedDraft.calcificationArcDeg).toBe(270);

    const jsonStr = exportCasePackageJson(built);
    const reimported = importCasePackageJson(jsonStr);
    expect(reimported.id).toBe(built.id);
    expect(reimported.lesionAnnotation?.syntax.totalScore).toBe(
      built.lesionAnnotation?.syntax.totalScore
    );

    // Mock localStorage in Node to verify CRUD helpers cleanly
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
      key: (idx: number) => Array.from(store.keys())[idx] ?? null,
      get length() {
        return store.size;
      },
    } as Storage;
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
    });

    const afterSave = saveUpcomingCase(built);
    expect(afterSave).toHaveLength(1);
    expect(loadUpcomingCases()[0].id).toBe(built.id);
    const afterDel = deleteUpcomingCase(built.id);
    expect(afterDel).toHaveLength(0);
  });
});
