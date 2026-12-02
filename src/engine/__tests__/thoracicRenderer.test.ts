import { describe, expect, it, vi } from 'vitest';
import {
  CARDIAC_ISOCENTER_LPS,
  createCardiacCamera,
  getCardiacOrientationLabels,
  projectCardiac3DTo2D,
} from '../thoracicProjection';
import {
  isRealCtDrrActive,
  isWebGlThoracicActive,
  renderThoracicFluoroFrame,
} from '../webglThoracicEngine';
import { isRealThoraxCtReady } from '../realThoraxCtVolume';
import { decompressMaybeGzip } from '../realAnatomyAssets';
import { buildRealAnatomyPartGeometry } from '../../components/BeatingHeart3D';
import { getCardiacCases } from '../../data/cardiacCases';
import { createInitialKinematics } from '../cardiacKinematics';
import type {
  AnatomyMeshPartKey,
  CardiacCArmAngles,
  CardiacSimulationState,
  PciDeviceId,
  PciDeviceState,
  RealAnatomyMeshes,
} from '../../types/coronary';

function makeAngles(laoRaoDeg: number, cranCaudDeg: number): CardiacCArmAngles {
  return {
    laoRaoDeg,
    cranCaudDeg,
    fovCm: 20,
    panX: 0,
    panY: 0,
    collimationX: 0.04,
    collimationY: 0.04,
  };
}

function makeStubCanvas2DContext(): CanvasRenderingContext2D {
  const noop = vi.fn();
  const grad = { addColorStop: vi.fn() };
  return {
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: vi.fn(),
    arc: noop,
    ellipse: noop,
    rect: noop,
    clip: noop,
    fill: noop,
    stroke: vi.fn(),
    fillRect: noop,
    strokeRect: noop,
    fillText: vi.fn(),
    measureText: vi.fn((txt: string) => ({ width: txt.length * 5.2 })),
    drawImage: noop,
    setLineDash: noop,
    setTransform: noop,
    createRadialGradient: vi.fn(() => grad),
    createLinearGradient: vi.fn(() => grad),
    fillStyle: '',
    strokeStyle: '',
    font: '',
    lineWidth: 1,
    lineCap: 'round',
    lineJoin: 'round',
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: true,
  } as unknown as CanvasRenderingContext2D;
}

describe('thoracicProjection — DICOM LPS cardiac C-arm invariants', () => {
  it('shifts thoracic spine RIGHT in LAO and LEFT in RAO', () => {
    const spinePoint = { x: CARDIAC_ISOCENTER_LPS.x, y: 86, z: CARDIAC_ISOCENTER_LPS.z };
    const camAp = createCardiacCamera(makeAngles(0, 0), 640, 480);
    const camLao = createCardiacCamera(makeAngles(45, 0), 640, 480);
    const camRao = createCardiacCamera(makeAngles(-30, 0), 640, 480);

    const pAp = projectCardiac3DTo2D(spinePoint, camAp);
    const pLao = projectCardiac3DTo2D(spinePoint, camLao);
    const pRao = projectCardiac3DTo2D(spinePoint, camRao);

    expect(pAp.visible).toBe(true);
    expect(pLao.visible).toBe(true);
    expect(pRao.visible).toBe(true);

    // AP keeps midline spine near horizontal center
    expect(Math.abs(pAp.x - 320)).toBeLessThan(6);
    // LAO (+45°) shifts posterior spine markedly to viewer RIGHT
    expect(pLao.x).toBeGreaterThan(pAp.x + 80);
    // RAO (-30°) shifts posterior spine markedly to viewer LEFT
    expect(pRao.x).toBeLessThan(pAp.x - 60);
  });

  it('lifts hemidiaphragm dome UP in CRANIAL and drops it DOWN in CAUDAL', () => {
    const diaphDome = { x: CARDIAC_ISOCENTER_LPS.x, y: 32, z: -84 };
    const camAp = createCardiacCamera(makeAngles(0, 0), 640, 480);
    const camCran = createCardiacCamera(makeAngles(0, 30), 640, 480);
    const camCaud = createCardiacCamera(makeAngles(0, -30), 640, 480);

    const pAp = projectCardiac3DTo2D(diaphDome, camAp);
    const pCran = projectCardiac3DTo2D(diaphDome, camCran);
    const pCaud = projectCardiac3DTo2D(diaphDome, camCaud);

    // Smaller screen Y = higher up into the inferior cardiac FOV
    expect(pCran.y).toBeLessThan(pAp.y - 25);
    expect(pCaud.y).toBeGreaterThan(pAp.y + 8);
  });

  it('separates LAD up-left and LCx down-right in classic Spider (LAO 45° CAUD 30°)', () => {
    const camSpider = createCardiacCamera(makeAngles(45, -30), 640, 480);
    const lmBif = { x: 18, y: 4, z: 6 };
    const ladMid = { x: 32, y: -28, z: -18 };
    const lcxMid = { x: 40, y: 24, z: -22 };

    const pLm = projectCardiac3DTo2D(lmBif, camSpider);
    const pLad = projectCardiac3DTo2D(ladMid, camSpider);
    const pLcx = projectCardiac3DTo2D(lcxMid, camSpider);

    // In Spider, LAD projects left & superior relative to LCx (which sweeps right & inferior toward spine)
    expect(pLad.x).toBeLessThan(pLcx.x - 40);
    expect(pLad.y).toBeLessThan(pLcx.y - 20);
    expect(pLm.visible).toBe(true);

    const labels = getCardiacOrientationLabels(makeAngles(45, -30));
    expect(labels.shortViewName).toContain('SPIDER');
    expect(labels.angleTag).toContain('LAO 45°');
    expect(labels.angleTag).toContain('CAUD 30°');
  });
});

describe('webglThoracicEngine — fallback rendering & AEC kVp response', () => {
  it('renders cleanly via Canvas2D fallback in Node and raises AEC kVp/mA in steep Spider', () => {
    const cases = getCardiacCases();
    const cardiacCase = cases[1] ?? cases[0];
    const graph = cardiacCase.graph;
    const kinematics = createInitialKinematics(graph, cardiacCase.initialLesion, 72);

    const nodeList = graph.orderedNodeIds.slice(0, 12);
    const sampleCurve = nodeList.map((id) => ({
      position: { ...graph.nodes[id].position },
      nodeId: id,
      radiusMm: graph.nodes[id].radius,
      wallContact: 0,
    }));

    const mkDev = (id: PciDeviceId, inserted: boolean): PciDeviceState => ({
      id,
      name: id,
      shortName: id,
      modelName: id,
      outerDiameterMm: id === 'guide' ? 2.0 : id === 'wire' ? 0.36 : 1.1,
      color: '#ffffff',
      insertionMm: inserted ? 45 : 0,
      pathNodeIds: inserted ? nodeList : [],
      tipPosition: sampleCurve[sampleCurve.length - 1].position,
      tipNodeId: nodeList[nodeList.length - 1],
      tipSubT: 0,
      curvePoints: inserted ? sampleCurve : [],
      torqueDeg: 25,
      distalTorqueDeg: 20,
      jTipPoints:
        id === 'wire'
          ? [
              sampleCurve[sampleCurve.length - 1].position,
              {
                x: sampleCurve[sampleCurve.length - 1].position.x + 1.5,
                y: sampleCurve[sampleCurve.length - 1].position.y - 1.0,
                z: sampleCurve[sampleCurve.length - 1].position.z - 0.8,
              },
            ]
          : undefined,
      inserted,
      tipForceN: 0.4,
      buckling: false,
      markerProxPos: sampleCurve[4]?.position,
      markerDistPos: sampleCurve[sampleCurve.length - 1]?.position,
    });

    const nodeConc: Record<string, number> = {};
    const nodeFlow: Record<string, number> = {};
    for (const id of graph.orderedNodeIds) {
      nodeConc[id] = 0.82;
      nodeFlow[id] = 0.9;
    }

    const sim: CardiacSimulationState = {
      caseId: cardiacCase.id,
      running: true,
      fluoroPedalDown: true,
      fluoroMode: 'cine',
      auxPanelMode: 'heart3d',
      proctorEnabled: true,
      examMode: false,
      autopilotActive: false,
      autopilotPhase: '',
      cArm: makeAngles(0, 0),
      coaxial: {
        activeDevice: 'balloon',
        devices: {
          guide: mkDev('guide', true),
          wire: mkDev('wire', true),
          balloon: mkDev('balloon', true),
          stent: mkDev('stent', false),
          nc_balloon: mkDev('nc_balloon', false),
        },
        guideSeating: { status: 'coaxial', backupSupportN: 1.0, ostialDepthMm: 3 },
        indeflator: {
          connectedDevice: 'balloon',
          pressureAtm: 10,
          targetAtm: 10,
          inflatedDiameterMm: 2.6,
          dogBoning: 0.72,
          inflationDurationSec: 4,
          ruptured: false,
        },
        deployedStent: {
          present: true,
          modelName: 'DES 3.0x22',
          centerArcMm: cardiacCase.initialLesion.centerArcMm,
          nodeIds: cardiacCase.initialLesion.coveredNodeIds,
          nominalDiameterMm: 3.0,
          lengthMm: 22,
          currentDiameterMm: 2.6,
          expansionPct: 76,
          malappositionMm: 0.28,
          calciumFractured: false,
          curvePoints: sampleCurve.slice(3, 10).map((c) => c.position),
        },
        hapticForceN: 0.4,
        maxWallStress: 0.2,
        upcomingBifurcation: null,
      },
      lesion: { ...cardiacCase.initialLesion },
      kinematics: {
        ...kinematics,
        wallContacts: [
          {
            position: { ...sampleCurve[6].position },
            normal: { x: 1, y: 0, z: 0 },
            bulgeMm: 0.65,
            radiusOfInfluenceMm: 8.5,
            strain: 0.6,
            nodeId: sampleCurve[6].nodeId,
            deviceId: 'wire',
          },
        ],
        maxWallBulgeMm: 0.65,
      },
      hemo: {
        heartRateBpm: 72,
        systolicAo: 124,
        diastolicAo: 76,
        meanAo: 92,
        systolicPd: 100,
        diastolicPd: 58,
        meanPd: 72,
        spo2: 98,
        stElevationMm: 0,
        rhythm: 'sinus',
        pressureStatus: 'normal',
        pdPaResting: 0.88,
        ifrValue: 0.78,
        ffrValue: 0.64,
        pressureWireDistal: true,
        wireEqualized: true,
        hyperemiaActiveSec: 0,
        wfpActive: false,
        timiGrade: 3,
        mbgGrade: 3,
        ctfcFrames: 22,
        stripSamples: 200,
        ecgStrip: new Float32Array(200),
        aoStrip: new Float32Array(200),
        pdStrip: new Float32Array(200),
        wfpStrip: new Uint8Array(200),
        stripHead: 0,
        stripTimeSec: 0,
      },
      contrast: {
        injecting: true,
        rateMlPerSec: 4,
        nodeConcentration: nodeConc,
        nodeFlowFactor: nodeFlow,
        myocardialBlush: 0.7,
        roadmapConcentrations: nodeConc,
        roadmapCaptured: true,
        cineElapsedSec: 1.2,
        cineActive: true,
        octFlushActiveSec: 0,
        aorticReflux: 0.4,
      },
      complications: {
        vasospasm: {
          active: false,
          severity: 0,
          segmentName: '',
          affectedNodeIds: [],
          ntgActiveSec: 0,
          ntgDosesMcg: 0,
        },
        noReflow: { active: false, severity: 0, adenosineActiveSec: 0 },
        perforation: {
          active: true,
          sealed: false,
          ellisGrade: 3,
          position: { ...sampleCurve[7].position },
          nodeId: sampleCurve[7].nodeId,
          segmentName: 'Mid LAD',
          extravasationMl: 4.5,
          plumeIntensity: 0.8,
          tamponadeProgress: 0.2,
          hypotensionDeltaMmHg: 15,
        },
        ischemia: { active: false, balloonIschemiaSec: 0, stSurgeMm: 0 },
        ostialDissection: false,
      },
      skinDose: {
        cols: 18,
        rows: 9,
        gridMgy: new Float32Array(18 * 9),
        peakSkinDoseMgy: 120,
        hotspotLaoRaoDeg: 45,
        hotspotCranCaudDeg: -30,
        alaraAdvice: null,
      },
      metrics: {
        procedureElapsedSec: 60,
        fluoroTimeSec: 25,
        cineTimeSec: 8,
        cineRunsCount: 2,
        dapMgyCm2: 14500,
        contrastUsedMl: 28,
        peakForceN: 0.8,
        complicationEvents: 0,
        timiGrade: 3,
        mbgGrade: 3,
        finalStenosisPct: 24,
        finalStentExpansionPct: 76,
        finalFfr: 0.84,
        finalIfr: 0.91,
        physiologyAssessed: true,
        intravascularImagingUsed: false,
        stentBoostUsed: false,
        deferredPciAppropriately: false,
        finalCinePerformed: false,
        warnings: [],
        proctorSteps: [],
        overallScore: 85,
      },
      imagingPullbackFrac: 0.5,
    };

    expect(isWebGlThoracicActive()).toBe(false);
    expect(isRealCtDrrActive()).toBe(false);
    expect(isRealThoraxCtReady()).toBe(false);

    const ctx = makeStubCanvas2DContext();
    const resAp = renderThoracicFluoroFrame(ctx, 640, 480, cardiacCase, sim);
    expect(resAp.gpuActive).toBe(false);
    expect(resAp.realCtActive).toBe(false);
    expect(resAp.kVp).toBeGreaterThanOrEqual(72);
    expect(resAp.mA).toBeGreaterThanOrEqual(250);
    // C2-smooth Catmull-Rom cubic Bezier splines are actively used for iodine & hardware
    expect((ctx.bezierCurveTo as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(10);

    // Steep Spider (LAO 45° CAUD 30°) requires noticeably higher AEC kVp and mA than AP
    sim.cArm = makeAngles(45, -30);
    const resSpider = renderThoracicFluoroFrame(ctx, 640, 480, cardiacCase, sim);
    expect(resSpider.kVp).toBeGreaterThan(resAp.kVp + 8);
    expect(resSpider.mA).toBeGreaterThan(resAp.mA + 100);

    // Dynamic Coronary Roadmap mode renders cleanly when captured
    sim.fluoroMode = 'roadmap';
    sim.contrast.cineActive = false;
    const resDcr = renderThoracicFluoroFrame(ctx, 640, 480, cardiacCase, sim);
    expect(resDcr.kVp).toBeGreaterThanOrEqual(70);
    expect(resDcr.mA).toBeLessThan(resSpider.mA);

    // Uncaptured DCR Roadmap & native active guidewire must emit ZERO yellow/amber strokes
    const strokeColors: string[] = [];
    const trackedCtx = makeStubCanvas2DContext();
    trackedCtx.stroke = vi.fn(() => {
      if (typeof trackedCtx.strokeStyle === 'string') strokeColors.push(trackedCtx.strokeStyle);
    });
    sim.fluoroMode = 'roadmap';
    sim.contrast.roadmapCaptured = false;
    sim.coaxial.activeDevice = 'wire';
    renderThoracicFluoroFrame(trackedCtx, 640, 480, cardiacCase, sim);
    expect(strokeColors.some((s) => s.includes('217, 155, 38') || s.includes('248, 214, 134'))).toBe(false);

    // Once roadmapCaptured === true, smooth amber DCR roadmap strokes appear
    strokeColors.length = 0;
    sim.contrast.roadmapCaptured = true;
    renderThoracicFluoroFrame(trackedCtx, 640, 480, cardiacCase, sim);
    expect(strokeColors.some((s) => s.includes('217, 155, 38') || s.includes('248, 214, 134'))).toBe(true);

    // Practice-mode Pins overlay renders Prox/Dist LZ & callout pin labels, suppressed in examMode
    const fillTextSpy = ctx.fillText as ReturnType<typeof vi.fn>;
    fillTextSpy.mockClear();
    renderThoracicFluoroFrame(ctx, 640, 480, cardiacCase, sim, {
      showPins: true,
      calloutPins: cardiacCase.calloutPins,
      lesionAnnotation: cardiacCase.lesionAnnotation,
    });
    expect(fillTextSpy.mock.calls.length).toBeGreaterThanOrEqual(2);

    fillTextSpy.mockClear();
    sim.examMode = true;
    renderThoracicFluoroFrame(ctx, 640, 480, cardiacCase, sim, {
      showPins: true,
      calloutPins: cardiacCase.calloutPins,
      lesionAnnotation: cardiacCase.lesionAnnotation,
    });
    expect(fillTextSpy.mock.calls.length).toBe(0);
  });

  it('renders flagship real full-CT case, Kawasaki giant aneurysm (r <= 10.5 mm) and Post-CABG bypass cases cleanly', () => {
    const cases = getCardiacCases();
    const specialCases = cases.filter(
      (c) =>
        c.id === 'cta-cardio-real-lad' ||
        c.id === 'kawasaki-giant-aneurysm' ||
        c.id === 'post-cabg-svg-pci'
    );
    expect(specialCases.length).toBe(3);

    for (const c of specialCases) {
      const kin = createInitialKinematics(c.graph, c.initialLesion, 72);
      const nodeConc: Record<string, number> = {};
      const nodeFlow: Record<string, number> = {};
      for (const id of c.graph.orderedNodeIds) {
        nodeConc[id] = 0.85;
        nodeFlow[id] = 0.9;
      }
      const emptyDev = (id: PciDeviceId): PciDeviceState => ({
        id,
        name: id,
        shortName: id,
        modelName: id,
        outerDiameterMm: id === 'guide' ? 2.0 : 0.36,
        color: '#ffffff',
        insertionMm: 0,
        pathNodeIds: [],
        tipPosition: { x: 0, y: 0, z: 0 },
        tipNodeId: c.graph.rootNodeId,
        tipSubT: 0,
        curvePoints: [],
        torqueDeg: 0,
        distalTorqueDeg: 0,
        inserted: false,
        tipForceN: 0,
        buckling: false,
      });

      const sim: CardiacSimulationState = {
        caseId: c.id,
        running: true,
        fluoroPedalDown: true,
        fluoroMode: 'cine',
        auxPanelMode: 'heart3d',
        proctorEnabled: true,
        examMode: false,
        autopilotActive: false,
        autopilotPhase: '',
        cArm: { ...c.defaultView },
        coaxial: {
          activeDevice: 'guide',
          devices: {
            guide: emptyDev('guide'),
            wire: emptyDev('wire'),
            balloon: emptyDev('balloon'),
            stent: emptyDev('stent'),
            nc_balloon: emptyDev('nc_balloon'),
          },
          guideSeating: { status: 'coaxial', backupSupportN: 1.0, ostialDepthMm: 2 },
          indeflator: {
            connectedDevice: null,
            pressureAtm: 0,
            targetAtm: 0,
            inflatedDiameterMm: 0,
            dogBoning: 0,
            inflationDurationSec: 0,
            ruptured: false,
          },
          deployedStent: null,
          hapticForceN: 0,
          maxWallStress: 0,
          upcomingBifurcation: null,
        },
        lesion: { ...c.initialLesion },
        kinematics: kin,
        hemo: {
          heartRateBpm: 72,
          systolicAo: 124,
          diastolicAo: 76,
          meanAo: 92,
          systolicPd: 100,
          diastolicPd: 58,
          meanPd: 72,
          spo2: 98,
          stElevationMm: 0,
          rhythm: 'sinus',
          pressureStatus: 'normal',
          pdPaResting: 0.9,
          ifrValue: 0.85,
          ffrValue: 0.74,
          pressureWireDistal: false,
          wireEqualized: true,
          hyperemiaActiveSec: 0,
          wfpActive: false,
          timiGrade: 3,
          mbgGrade: 3,
          ctfcFrames: 22,
          stripSamples: 200,
          ecgStrip: new Float32Array(200),
          aoStrip: new Float32Array(200),
          pdStrip: new Float32Array(200),
          wfpStrip: new Uint8Array(200),
          stripHead: 0,
          stripTimeSec: 0,
        },
        contrast: {
          injecting: true,
          rateMlPerSec: 4,
          nodeConcentration: nodeConc,
          nodeFlowFactor: nodeFlow,
          myocardialBlush: 0.6,
          roadmapConcentrations: nodeConc,
          roadmapCaptured: true,
          cineElapsedSec: 1.0,
          cineActive: true,
          octFlushActiveSec: 0,
          aorticReflux: 0.2,
        },
        complications: {
          vasospasm: {
            active: false,
            severity: 0,
            segmentName: '',
            affectedNodeIds: [],
            ntgActiveSec: 0,
            ntgDosesMcg: 0,
          },
          noReflow: { active: false, severity: 0, adenosineActiveSec: 0 },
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
          ischemia: { active: false, balloonIschemiaSec: 0, stSurgeMm: 0 },
          ostialDissection: false,
        },
        skinDose: {
          cols: 18,
          rows: 9,
          gridMgy: new Float32Array(18 * 9),
          peakSkinDoseMgy: 60,
          hotspotLaoRaoDeg: 0,
          hotspotCranCaudDeg: 0,
          alaraAdvice: null,
        },
        metrics: {
          procedureElapsedSec: 10,
          fluoroTimeSec: 5,
          cineTimeSec: 2,
          cineRunsCount: 1,
          dapMgyCm2: 4000,
          contrastUsedMl: 12,
          peakForceN: 0.2,
          complicationEvents: 0,
          timiGrade: 3,
          mbgGrade: 3,
          finalStenosisPct: c.initialLesion.percentDiameterStenosis,
          finalStentExpansionPct: 0,
          finalFfr: 0.74,
          finalIfr: 0.85,
          physiologyAssessed: false,
          intravascularImagingUsed: false,
          stentBoostUsed: false,
          deferredPciAppropriately: false,
          finalCinePerformed: false,
          warnings: [],
          proctorSteps: [],
          overallScore: 0,
        },
        imagingPullbackFrac: 0.5,
      };

      const ctx = makeStubCanvas2DContext();
      const res = renderThoracicFluoroFrame(ctx, 640, 480, c, sim, {
        showPins: true,
        calloutPins: c.calloutPins,
        lesionAnnotation: c.lesionAnnotation,
      });
      expect(Number.isFinite(res.kVp)).toBe(true);
      expect(Number.isFinite(res.mA)).toBe(true);
      expect((ctx.fillText as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('BeatingHeart3D — real CT-extracted 5-part surface mesh geometry & outward winding', () => {
  it('converts all 3 bundled real CT anatomy meshes to Three.js space with strictly outward normals', async () => {
    const fsMod = (await import(/* @vite-ignore */ 'node:' + 'fs')) as {
      readFileSync(p: URL): Uint8Array;
    };
    const files = [
      'cta_cardio_meshes.json.gz',
      'vmr_0066_meshes.json.gz',
      'vmr_0076_meshes.json.gz',
    ];
    const expectedParts: AnatomyMeshPartKey[] = ['heart', 'bloodPool', 'aorta', 'pulmonary', 'venaCava'];

    for (const file of files) {
      const fileUrl = new URL(`../../../public/ct-volumes/${file}`, import.meta.url);
      const raw = new Uint8Array(fsMod.readFileSync(fileUrl));
      const plain = await decompressMaybeGzip(raw);
      const parsed = JSON.parse(new TextDecoder('utf-8').decode(plain)) as RealAnatomyMeshes;

      for (const partKey of expectedParts) {
        const part = parsed.parts[partKey];
        expect(part, `${file}:${partKey}`).toBeDefined();
        const built = buildRealAnatomyPartGeometry(part!);
        expect(built, `${file}:${partKey} built`).not.toBeNull();
        expect(built!.signedVolumeCm3).toBeGreaterThan(15);

        const pos = built!.geometry.getAttribute('position');
        const nrm = built!.geometry.getAttribute('normal');
        const idx = built!.geometry.getIndex();
        expect(pos.count).toBeGreaterThan(200);
        expect(nrm.count).toBe(pos.count);
        expect(idx).not.toBeNull();

        // Verify signed volume AFTER winding correction is strictly positive (outward CCW!)
        let checkVol6 = 0;
        const P = pos.array as Float32Array;
        const I = idx!.array;
        for (let t = 0; t < I.length; t += 3) {
          const a = I[t] * 3;
          const b = I[t + 1] * 3;
          const c = I[t + 2] * 3;
          checkVol6 +=
            P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) +
            P[a + 1] * (P[b + 2] * P[c] - P[b] * P[c + 2]) +
            P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
        }
        expect(checkVol6).toBeGreaterThan(0);

        // Verify outward vertex normals & zero NaN values
        let outwardDotSum = 0;
        const N = nrm.array as Float32Array;
        for (let i = 0; i < pos.count; i++) {
          const o = i * 3;
          expect(Number.isFinite(P[o])).toBe(true);
          expect(Number.isFinite(N[o])).toBe(true);
          outwardDotSum += P[o] * N[o] + P[o + 1] * N[o + 1] + P[o + 2] * N[o + 2];
        }
        expect(outwardDotSum).toBeGreaterThan(0);

        built!.geometry.dispose();
      }
    }
  });
});
