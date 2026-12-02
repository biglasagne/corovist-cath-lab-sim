import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Cpu,
  Crosshair,
  Download,
  FileUp,
  HeartPulse,
  Layers,
  Loader2,
  Lock,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import type {
  AnatomyMeshPartKey,
  CardiacCase,
  CoronaryLesionState,
  MedinaClass,
  RealAnatomyMeshes,
  ScctSegmentNumber,
  SegLabelId,
  Vec3,
} from '../types/coronary';
import { ANATOMY_TEMPLATES, CARDIAC_WORKING_VIEWS } from '../data/cardiacCases';
import { computeContrastBudgetMl, SCCT_SEGMENTS_LIST } from '../data/scctSegments';
import {
  buildCoronaryGraphFromAngioTrace,
  buildCoronaryGraphFromCenterlinePoints,
  buildCoronaryGraphFromMprWaypoints,
  buildUpcomingCardiacCase,
  exportCasePackageJson,
  importCasePackageJson,
  parseDicomSeriesFiles,
  parseLegacyVtk,
  parseNiftiBuffer,
  parseObjText,
  parseStlBuffer,
  parseVtpPolyData,
  type CardiacCtaVolume,
  type ParsedCenterlineData,
  type UpcomingCaseDraft,
} from '../engine/realCaseImporters';
import {
  runCloudAutoSegmentation,
  runLocalBrowserAutoSegmentation,
  type CloudAutoSegResult,
} from '../engine/realAnatomyAssets';
import { BeatingHeart3D } from './BeatingHeart3D';
import {
  createDefaultVisibleSegLabels,
  RealCtMprViewer,
  type CtWindowPreset,
} from './RealCtMprViewer';
import {
  Button,
  Chip,
  IconButton,
  SectionLabel,
  Segmented,
  cx,
  type SegmentedOption,
} from './coroUi';

export interface UpcomingCaseModalProps {
  open: boolean;
  initialTab: 'import' | 'builder';
  initialDraft?: UpcomingCaseDraft;
  onClose: () => void;
  onSaveCase: (upcomingCase: CardiacCase, launchImmediately: boolean) => void;
}

type ImportMode = 'idle' | 'mesh' | 'cta' | 'angio' | 'package';
type AngioTool = 'caliper' | 'vessel' | 'branch';

const MODAL_TABS: ReadonlyArray<SegmentedOption<'import' | 'builder'>> = [
  { value: 'import', label: 'Import patient files' },
  { value: 'builder', label: '60-second case builder' },
];

function createDefaultDraft(): UpcomingCaseDraft {
  return {
    caseCode: 'NEXT-0830-LAD',
    templateId: 'right_dom',
    patientAge: 68,
    patientSex: 'M',
    accessRoute: 'Right Radial (6F)',
    baselineHrBpm: 74,
    baselineBpSys: 132,
    baselineBpDia: 78,
    lvefPct: 54,
    egfrMlMin: 52,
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
    isCto: false,
    ctoBluntStump: false,
    recommendedGuide: '6F EBU 3.5',
    scheduledAtLabel: 'Tomorrow 08:30 · Lab 2',
    operatorNotes:
      'Calcific mid-LAD with D1 takeoff. Predilate 2.5 mm, verify IVUS expansion >85%, protect D1.',
  };
}

/**
 * Auto-extracts a smooth superior-to-inferior epicardial coronary artery centerline
 * from a Cardiac CTA slab using connected-component coronary vesselness filtering.
 */
function autoSeedHighHuWaypoints(
  volume: CardiacCtaVolume,
  targetSystem: 'LCA' | 'RCA' = 'LCA'
): Vec3[] {
  const [nx, ny, nz] = volume.dims;
  const [sx, sy, sz] = volume.spacingMm;
  const [ox, oy, oz] = volume.originMm;
  const cxPos = ox + (nx - 1) * 0.5 * sx;
  const cyPos = oy + (ny - 1) * 0.5 * sy;

  const jMin = Math.max(2, Math.floor(ny * 0.09));
  const jMax = Math.min(ny - 3, Math.floor(ny * 0.64));
  const iMin = Math.max(2, Math.floor(nx * 0.1));
  const iMax = Math.min(nx - 3, Math.floor(nx * 0.9));

  interface SliceBlob {
    k: number;
    mi: number;
    mj: number;
  }

  const collectTracks = (restrictHemisphere: boolean): SliceBlob[][] => {
    const blobs: SliceBlob[] = [];
    const visited = new Uint8Array(nx * ny);
    const queueI = new Int16Array(nx * ny);
    const queueJ = new Int16Array(nx * ny);

    for (let k = nz - 2; k >= 1; k--) {
      visited.fill(0);
      const sliceBase = k * nx * ny;
      for (let j = jMin; j <= jMax; j++) {
        for (let i = iMin; i <= iMax; i++) {
          const idx2d = i + j * nx;
          if (visited[idx2d]) continue;
          const hu = volume.data[sliceBase + idx2d];
          if (hu < 260 || hu > 560) continue;

          let head = 0;
          let tail = 0;
          visited[idx2d] = 1;
          queueI[tail] = i;
          queueJ[tail] = j;
          tail++;

          let sumI = 0;
          let sumJ = 0;
          let count = 0;

          while (head < tail) {
            const ci = queueI[head];
            const cj = queueJ[head];
            head++;
            sumI += ci;
            sumJ += cj;
            count++;

            for (let dj = -1; dj <= 1; dj++) {
              const nj = cj + dj;
              if (nj < jMin || nj > jMax) continue;
              for (let di = -1; di <= 1; di++) {
                const ni = ci + di;
                if (ni < iMin || ni > iMax) continue;
                const nIdx = ni + nj * nx;
                if (visited[nIdx]) continue;
                const nhu = volume.data[sliceBase + nIdx];
                if (nhu >= 260 && nhu <= 560) {
                  visited[nIdx] = 1;
                  queueI[tail] = ni;
                  queueJ[tail] = nj;
                  tail++;
                }
              }
            }
          }

          if (count >= 1 && count <= 24) {
            const mi = sumI / count;
            const mj = sumJ / count;
            if (restrictHemisphere) {
              if (targetSystem === 'LCA' && mi < nx * 0.48) continue;
              if (targetSystem === 'RCA' && mi > nx * 0.52) continue;
            }
            blobs.push({ k, mi, mj });
          }
        }
      }
    }

    const tracks: SliceBlob[][] = [];
    for (const blob of blobs) {
      let bestTrack: SliceBlob[] | null = null;
      let bestDist2 = Infinity;
      for (const track of tracks) {
        const last = track[track.length - 1];
        const dk = last.k - blob.k;
        if (dk >= 1 && dk <= 3) {
          const d2 = (blob.mi - last.mi) ** 2 + (blob.mj - last.mj) ** 2;
          if (d2 <= 36 && d2 < bestDist2) {
            bestDist2 = d2;
            bestTrack = track;
          }
        }
      }
      if (bestTrack) bestTrack.push(blob);
      else tracks.push([blob]);
    }
    tracks.sort((a, b) => b.length - a.length);
    return tracks;
  };

  let tracks = collectTracks(true);
  if (!tracks[0] || tracks[0].length < 4) {
    tracks = collectTracks(false);
  }

  const best = tracks[0];
  if (best && best.length >= 4) {
    const targetCount = Math.min(10, Math.max(5, Math.round(best.length / 3)));
    const sampled: Vec3[] = [];
    for (let s = 0; s < targetCount; s++) {
      const idx = Math.min(
        best.length - 1,
        Math.round((s / Math.max(1, targetCount - 1)) * (best.length - 1))
      );
      const b = best[idx];
      sampled.push({
        x: ox + b.mi * sx,
        y: oy + b.mj * sy,
        z: oz + b.k * sz,
      });
    }
    if (sampled.length >= 3) return sampled;
  }

  const sideSign = targetSystem === 'RCA' ? -1 : 1;
  return [0.78, 0.7, 0.62, 0.54, 0.45, 0.36, 0.28].map((zf, idx) => ({
    x: cxPos + sideSign * (12 + idx * 2.8),
    y: cyPos - 12 - idx * 2.2,
    z: oz + zf * (nz - 1) * sz,
  }));
}

export const UpcomingCaseModal: React.FC<UpcomingCaseModalProps> = ({
  open,
  initialTab,
  initialDraft,
  onClose,
  onSaveCase,
}) => {
  const [tab, setTab] = useState<'import' | 'builder'>(initialTab);
  const [draft, setDraft] = useState<UpcomingCaseDraft>(() => initialDraft ?? createDefaultDraft());

  // Mode A Import State
  const [importMode, setImportMode] = useState<ImportMode>('idle');
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importFileName, setImportFileName] = useState<string>('');
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Mode A1 (3D Mesh / Centerline)
  const [parsedMesh, setParsedMesh] = useState<ParsedCenterlineData | null>(null);
  const [meshTargetSys, setMeshTargetSys] = useState<'LCA' | 'RCA'>('LCA');
  const [meshUnit, setMeshUnit] = useState<'auto' | 'mm' | 'cm'>('auto');
  const [meshOrient, setMeshOrient] = useState<'auto' | 'lps' | 'ras'>('auto');
  const [importedPackageCase, setImportedPackageCase] = useState<CardiacCase | null>(null);

  // Mode A2 (Cardiac CTA Volume + Dual Cloud/Local Auto-Segmentation + 3-Plane MPR)
  const [ctaVolume, setCtaVolume] = useState<CardiacCtaVolume | null>(null);
  const [ctaSourceFile, setCtaSourceFile] = useState<File | null>(null);
  const [ctaRawBytes, setCtaRawBytes] = useState<Uint8Array | null>(null);
  const [ctaWindowPreset, setCtaWindowPreset] = useState<CtWindowPreset>('cta');
  const [ctaWaypoints, setCtaWaypoints] = useState<Vec3[]>([]);
  const [ctaTargetSys, setCtaTargetSys] = useState<'LCA' | 'RCA'>('LCA');
  const [ctaSegMask, setCtaSegMask] = useState<Uint8Array | null>(null);
  const [ctaAnatomyMeshes, setCtaAnatomyMeshes] = useState<RealAnatomyMeshes | null>(null);
  const [ctaCloudResult, setCtaCloudResult] = useState<CloudAutoSegResult | null>(null);
  const [ctaLocalStats, setCtaLocalStats] = useState<{
    heartVoxels: number;
    aortaVoxels: number;
    coronaryVoxels: number;
    calciumVoxels: number;
  } | null>(null);
  const [ctaSegBusy, setCtaSegBusy] = useState<'idle' | 'cloud' | 'local'>('idle');
  const [ctaSegStage, setCtaSegStage] = useState<string>('');
  const [ctaSegNotice, setCtaSegNotice] = useState<string | null>(null);
  const [ctaShowSegOverlay, setCtaShowSegOverlay] = useState(true);
  const [ctaSegOpacity, setCtaSegOpacity] = useState(0.38);
  const [ctaVisibleLabels, setCtaVisibleLabels] = useState<Record<SegLabelId, boolean>>(
    createDefaultVisibleSegLabels
  );
  const [ctaSlicePlanesMm, setCtaSlicePlanesMm] = useState<{
    x: number;
    y: number;
    z: number;
  } | null>(null);

  const ctaVisibleAnatomyParts = useMemo<Partial<Record<AnatomyMeshPartKey, boolean>>>(
    () => ({
      heart: ctaVisibleLabels[1],
      bloodPool: ctaVisibleLabels[2],
      aorta: ctaVisibleLabels[3],
      pulmonary: ctaVisibleLabels[4],
      venaCava: ctaVisibleLabels[5],
    }),
    [ctaVisibleLabels]
  );

  // Mode A3 (2D Diagnostic Angiogram Unprojector)
  const [angioDataUrl, setAngioDataUrl] = useState<string | null>(null);
  const [angioDims, setAngioDims] = useState<{ w: number; h: number }>({ w: 512, h: 512 });
  const [angioTool, setAngioTool] = useState<AngioTool>('caliper');
  const [angioCaliper, setAngioCaliper] = useState<Array<{ x: number; y: number }>>([]);
  const [angioVesselPts, setAngioVesselPts] = useState<Array<{ x: number; y: number }>>([]);
  const [angioBranchPts, setAngioBranchPts] = useState<Array<{ x: number; y: number }>>([]);
  const [angioFrench, setAngioFrench] = useState<5 | 6 | 7>(6);
  const [angioViewId, setAngioViewId] = useState<string>('rao_cran');
  const [angioTargetSys, setAngioTargetSys] = useState<'LCA' | 'RCA'>('LCA');
  const angioCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const angioImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setDraft(initialDraft ? { ...initialDraft } : createDefaultDraft());
    setImportError(null);
    if (initialTab === 'builder') {
      setImportMode('idle');
    }
  }, [open, initialTab, initialDraft]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  useEffect(() => {
    if (importMode !== 'angio' || !angioDataUrl) return;
    const canvas = angioCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const renderOverlay = (img: HTMLImageElement | null) => {
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.fillStyle = '#070a0f';
      ctx.fillRect(0, 0, cw, ch);
      if (img) ctx.drawImage(img, 0, 0, cw, ch);

      const sx = cw / Math.max(1, angioDims.w);
      const sy = ch / Math.max(1, angioDims.h);

      if (angioCaliper.length > 0) {
        ctx.strokeStyle = '#f2b84b';
        ctx.fillStyle = '#f2b84b';
        ctx.lineWidth = 2;
        if (angioCaliper.length === 2) {
          ctx.beginPath();
          ctx.moveTo(angioCaliper[0].x * sx, angioCaliper[0].y * sy);
          ctx.lineTo(angioCaliper[1].x * sx, angioCaliper[1].y * sy);
          ctx.stroke();
        }
        angioCaliper.forEach((p) => {
          ctx.beginPath();
          ctx.arc(p.x * sx, p.y * sy, 3.5, 0, Math.PI * 2);
          ctx.fill();
        });
      }

      if (angioVesselPts.length > 0) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        angioVesselPts.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(p.x * sx, p.y * sy);
          else ctx.lineTo(p.x * sx, p.y * sy);
        });
        ctx.stroke();
        angioVesselPts.forEach((p, idx) => {
          const isMid =
            angioVesselPts.length >= 4 &&
            idx >= Math.floor(angioVesselPts.length * 0.35) &&
            idx <= Math.ceil(angioVesselPts.length * 0.65);
          ctx.fillStyle = isMid ? '#f06464' : '#38bdf8';
          ctx.beginPath();
          ctx.arc(p.x * sx, p.y * sy, isMid ? 3.8 : 2.8, 0, Math.PI * 2);
          ctx.fill();
        });
      }

      if (angioBranchPts.length > 0) {
        ctx.strokeStyle = '#4fd1b5';
        ctx.fillStyle = '#4fd1b5';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        angioBranchPts.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(p.x * sx, p.y * sy);
          else ctx.lineTo(p.x * sx, p.y * sy);
        });
        ctx.stroke();
        angioBranchPts.forEach((p) => {
          ctx.beginPath();
          ctx.arc(p.x * sx, p.y * sy, 2.6, 0, Math.PI * 2);
          ctx.fill();
        });
      }
    };

    if (angioImgRef.current && angioImgRef.current.src === angioDataUrl) {
      renderOverlay(angioImgRef.current);
      return;
    }

    const img = new Image();
    img.onload = () => {
      angioImgRef.current = img;
      setAngioDims({ w: img.naturalWidth || 512, h: img.naturalHeight || 512 });
      renderOverlay(img);
    };
    img.src = angioDataUrl;
  }, [importMode, angioDataUrl, angioDims, angioCaliper, angioVesselPts, angioBranchPts]);

  const angioTraceResult = useMemo(() => {
    if (importMode !== 'angio' || angioCaliper.length < 2 || angioVesselPts.length < 3) return null;
    const view =
      CARDIAC_WORKING_VIEWS.find((v) => v.id === angioViewId) ?? CARDIAC_WORKING_VIEWS[1];
    const startIdx = Math.max(1, Math.floor(angioVesselPts.length * 0.35));
    const endIdx = Math.min(
      angioVesselPts.length - 1,
      Math.max(startIdx + 1, Math.ceil(angioVesselPts.length * 0.65))
    );
    return buildCoronaryGraphFromAngioTrace({
      imageWidth: angioDims.w,
      imageHeight: angioDims.h,
      caliperPx: [angioCaliper[0], angioCaliper[1]],
      catheterFrench: angioFrench,
      laoRaoDeg: view.laoRaoDeg,
      cranCaudDeg: view.cranCaudDeg,
      vesselPointsPx: angioVesselPts,
      sideBranchPointsPx: angioBranchPts.length >= 2 ? angioBranchPts : undefined,
      lesionStartIdx: startIdx,
      lesionEndIdx: endIdx,
      stenosisPct: draft.stenosisPct,
      targetSystem: angioTargetSys,
    });
  }, [
    importMode,
    angioCaliper,
    angioVesselPts,
    angioBranchPts,
    angioDims,
    angioFrench,
    angioViewId,
    angioTargetSys,
    draft.stenosisPct,
  ]);

  const activeBuiltCase = useMemo<CardiacCase | null>(() => {
    if (tab === 'builder') {
      return buildUpcomingCardiacCase(draft);
    }
    if (importMode === 'package' && importedPackageCase) {
      return importedPackageCase;
    }
    if (importMode === 'mesh' && parsedMesh) {
      const graph = buildCoronaryGraphFromCenterlinePoints(parsedMesh, {
        targetSystem: meshTargetSys,
        unitOverride: meshUnit,
        orientationOverride: meshOrient,
      });
      return buildUpcomingCardiacCase({
        ...draft,
        scctSegment: meshTargetSys === 'RCA' ? 2 : draft.scctSegment === 2 ? 7 : draft.scctSegment,
        customGraph: graph,
        customSourceKind: 'USER_MESH_IMPORT',
        customRepositoryLabel: `Local ${parsedMesh.sourceFormat} (${importFileName || 'Mesh'})`,
      });
    }
    if (importMode === 'cta' && ctaCloudResult) {
      const built = buildUpcomingCardiacCase({
        ...draft,
        rvdMm: ctaCloudResult.lesion.referenceDiameterMm,
        lengthMm: ctaCloudResult.lesion.lengthMm,
        stenosisPct: ctaCloudResult.lesion.initialStenosisPct,
        calcificationArcDeg: Math.max(
          draft.calcificationArcDeg,
          ctaCloudResult.lesion.calcificationArcDeg
        ),
        scctSegment: ctaCloudResult.coronaryGraph.targetSystem === 'RCA' ? 2 : 7,
        customGraph: ctaCloudResult.coronaryGraph,
        customSourceKind: 'USER_CTA_IMPORT',
        customRepositoryLabel: `Cloud AI TotalSegmentator (${ctaCloudResult.stats.device})`,
      });
      return {
        ...built,
        initialLesion: ctaCloudResult.lesion,
        hasRealCtMpr: true,
        ctMprLabel: `Cloud AI Segmented Cardiac CT (${ctaCloudResult.stats.device} · ${ctaCloudResult.stats.elapsedSec.toFixed(1)}s)`,
        inlineAnatomyMeshes: ctaCloudResult.anatomyMeshes,
        inlineSegMask: ctaCloudResult.segMask,
        inlineMprNiiGzBytes: ctaCloudResult.mprNiiGzBytes,
        segStats: ctaCloudResult.stats,
      };
    }
    if (importMode === 'cta' && ctaVolume && ctaWaypoints.length >= 3) {
      const res = buildCoronaryGraphFromMprWaypoints(ctaVolume, ctaWaypoints, ctaTargetSys);
      const built = buildUpcomingCardiacCase({
        ...draft,
        rvdMm: res.estimatedRvdMm,
        calcificationArcDeg: Math.max(draft.calcificationArcDeg, res.estimatedCalciumArcDeg),
        scctSegment: ctaTargetSys === 'RCA' ? 2 : 7,
        customGraph: res.graph,
        customSourceKind: 'USER_CTA_IMPORT',
        customRepositoryLabel: `Local ${ctaVolume.format} CTA (${importFileName || 'Volume'})`,
      });
      return {
        ...built,
        hasRealCtMpr: Boolean(ctaRawBytes),
        ctMprLabel: `Local Segmented Cardiac CT (${importFileName || 'Volume'})`,
        ctAnatomyMeshUrl: './ct-volumes/cta_cardio_meshes.json.gz',
        inlineAnatomyMeshes: ctaAnatomyMeshes ?? undefined,
        inlineSegMask: ctaSegMask ?? undefined,
        inlineMprNiiGzBytes: ctaRawBytes ?? undefined,
      };
    }
    if (importMode === 'angio' && angioTraceResult) {
      return buildUpcomingCardiacCase({
        ...draft,
        lengthMm: angioTraceResult.lesionLengthMm,
        rvdMm: angioTraceResult.estimatedRvdMm,
        scctSegment: angioTargetSys === 'RCA' ? 2 : 7,
        customGraph: angioTraceResult.graph,
        customSourceKind: 'USER_ANGIO_TRACE',
        customRepositoryLabel: `Local 2D Angio QCA (${importFileName || 'Frame'})`,
        referenceAngioImageUrl: angioDataUrl ?? undefined,
      });
    }
    return null;
  }, [
    tab,
    draft,
    importMode,
    importedPackageCase,
    parsedMesh,
    meshTargetSys,
    meshUnit,
    meshOrient,
    importFileName,
    ctaVolume,
    ctaWaypoints,
    ctaTargetSys,
    ctaCloudResult,
    ctaAnatomyMeshes,
    ctaSegMask,
    ctaRawBytes,
    angioTraceResult,
    angioTargetSys,
    angioDataUrl,
  ]);

  const applyLocalBrowserAutoSeg = (vol: CardiacCtaVolume, sys: 'LCA' | 'RCA') => {
    setCtaSegBusy('local');
    setCtaSegNotice(null);
    setCtaCloudResult(null);
    setCtaAnatomyMeshes(null);
    try {
      const res = runLocalBrowserAutoSegmentation(vol, sys);
      setCtaSegMask(res.segMask);
      setCtaLocalStats(res.stats);
      setCtaShowSegOverlay(true);
      const nextWaypoints =
        vol.dims[0] >= 80 && res.waypointsMm.length >= 4
          ? res.waypointsMm
          : autoSeedHighHuWaypoints(vol, sys);
      setCtaWaypoints(nextWaypoints);
    } finally {
      setCtaSegBusy('idle');
    }
  };

  const handleRunCloudAutoSeg = async () => {
    const fileBlob =
      ctaSourceFile ??
      (ctaRawBytes ? new Blob([new Uint8Array(ctaRawBytes)], { type: 'application/gzip' }) : null);
    if (!fileBlob) {
      setCtaSegNotice(
        'Cloud AI Auto-Segment (GPU) requires a NIfTI (.nii/.nii.gz) or NRRD (.nrrd) file. Use Local Offline Auto-Segment for multi-file DICOM.'
      );
      return;
    }

    setCtaSegBusy('cloud');
    setCtaSegNotice(null);
    const stages = [
      '1/4 Uploading de-identified CT to loztop Cloud Run (NVIDIA L4)…',
      '2/4 Running TotalSegmentator (Heart, Chambers, Aorta, PA, SVC)…',
      '3/4 Extracting Coronary Arteries & Calcified Plaque (>450 HU)…',
      '4/4 Generating Patient-Specific 3D Meshes & Centerline Graph…',
    ];
    let stageIdx = 0;
    setCtaSegStage(stages[0]);
    const ticker = window.setInterval(() => {
      stageIdx = Math.min(stages.length - 1, stageIdx + 1);
      setCtaSegStage(stages[stageIdx]);
    }, 3500);

    try {
      const result = await runCloudAutoSegmentation(
        fileBlob,
        importFileName || 'cardiac_cta.nii.gz'
      );
      const parsedVol = await parseNiftiBuffer(
        new Uint8Array(result.mprNiiGzBytes).buffer,
        importFileName || 'cloud_segmented_ct.nii.gz'
      );
      setCtaVolume(parsedVol);
      setCtaRawBytes(result.mprNiiGzBytes);
      setCtaSegMask(result.segMask);
      setCtaAnatomyMeshes(result.anatomyMeshes);
      setCtaCloudResult(result);
      setCtaShowSegOverlay(true);
      setCtaWaypoints([]);
      setDraft((prev) => ({
        ...prev,
        caseCode: prev.caseCode.startsWith('CTA-') ? 'CLOUD-AI-CT' : prev.caseCode,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cloud Run GPU segmenter unreachable';
      setCtaSegNotice(
        `Cloud AI GPU unavailable or cold-starting (${msg}). Continue immediately with Local Offline Auto-Segment.`
      );
    } finally {
      window.clearInterval(ticker);
      setCtaSegStage('');
      setCtaSegBusy('idle');
    }
  };

  const processImportedFiles = async (fileList: File[] | FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setImportBusy(true);
    setImportError(null);
    setCtaSegNotice(null);
    setImportedPackageCase(null);

    try {
      const first = files[0];
      const lower = first.name.toLowerCase();
      setImportFileName(first.name);

      if (lower.endsWith('.json')) {
        const text = await first.text();
        const pkgCase = importCasePackageJson(text);
        setImportedPackageCase(pkgCase);
        setImportMode('package');
        return;
      }

      if (
        lower.endsWith('.vtp') ||
        lower.endsWith('.vtk') ||
        lower.endsWith('.obj') ||
        lower.endsWith('.stl')
      ) {
        let parsed: ParsedCenterlineData;
        if (lower.endsWith('.vtp')) parsed = parseVtpPolyData(await first.text());
        else if (lower.endsWith('.vtk')) parsed = parseLegacyVtk(await first.text());
        else if (lower.endsWith('.obj')) parsed = parseObjText(await first.text());
        else parsed = parseStlBuffer(await first.arrayBuffer());

        setParsedMesh(parsed);
        setMeshUnit('auto');
        setMeshOrient('auto');
        setDraft((prev) => ({
          ...prev,
          caseCode: first.name.replace(/\.[^.]+$/, '').slice(0, 14).toUpperCase(),
        }));
        setImportMode('mesh');
        return;
      }

      if (lower.endsWith('.nrrd')) {
        const ab = await first.arrayBuffer();
        setCtaSourceFile(first);
        setCtaRawBytes(new Uint8Array(ab));
        setCtaVolume(null);
        setCtaSegMask(null);
        setCtaCloudResult(null);
        setCtaAnatomyMeshes(null);
        setCtaLocalStats(null);
        setDraft((prev) => ({ ...prev, caseCode: 'NRRD-CT-01' }));
        setImportMode('cta');
        setCtaSegNotice(
          'NRRD scan staged. Click "Cloud AI Auto-Segment (GPU)" to segment on loztop Cloud Run and build 3D meshes + MPR.'
        );
        return;
      }

      if (lower.endsWith('.nii') || lower.endsWith('.nii.gz') || lower.endsWith('.gz')) {
        const ab = await first.arrayBuffer();
        const vol = await parseNiftiBuffer(ab, first.name);
        setCtaSourceFile(first);
        setCtaRawBytes(new Uint8Array(ab));
        setCtaVolume(vol);
        setCtaCloudResult(null);
        setCtaAnatomyMeshes(null);
        applyLocalBrowserAutoSeg(vol, ctaTargetSys);
        setDraft((prev) => ({
          ...prev,
          caseCode: lower.includes('cta_cardio') ? 'CTA-REAL-01' : 'CTA-LOCAL-01',
        }));
        setImportMode('cta');
        return;
      }

      if (lower.endsWith('.dcm') || files.every((f) => f.name.toLowerCase().endsWith('.dcm'))) {
        const vol = await parseDicomSeriesFiles(files);
        setCtaSourceFile(null);
        setCtaRawBytes(null);
        setCtaVolume(vol);
        setCtaCloudResult(null);
        setCtaAnatomyMeshes(null);
        applyLocalBrowserAutoSeg(vol, ctaTargetSys);
        setDraft((prev) => ({ ...prev, caseCode: 'DCM-LOCAL-01' }));
        setImportMode('cta');
        return;
      }

      if (
        lower.endsWith('.png') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.webp')
      ) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('Could not read angiogram image file.'));
          reader.readAsDataURL(first);
        });
        setAngioDataUrl(dataUrl);
        setAngioCaliper([]);
        setAngioVesselPts([]);
        setAngioBranchPts([]);
        setAngioTool('caliper');
        setDraft((prev) => ({ ...prev, caseCode: 'ANGIO-QCA-01' }));
        setImportMode('angio');
        return;
      }

      throw new Error(
        `Unsupported format "${first.name}". Supported: .vtp, .vtk, .stl, .obj, .nii.gz, .nrrd, .dcm, .png, .jpg, .corovist.json.`
      );
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to parse selected file.');
    } finally {
      setImportBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const applyQuickDemoAngioTrace = () => {
    const w = angioDims.w || 512;
    const h = angioDims.h || 512;
    setAngioCaliper([
      { x: w * 0.44, y: h * 0.16 },
      { x: w * 0.465, y: h * 0.16 },
    ]);
    setAngioVesselPts([
      { x: w * 0.46, y: h * 0.18 },
      { x: w * 0.51, y: h * 0.28 },
      { x: w * 0.55, y: h * 0.39 },
      { x: w * 0.58, y: h * 0.51 },
      { x: w * 0.56, y: h * 0.63 },
      { x: w * 0.5, y: h * 0.74 },
      { x: w * 0.42, y: h * 0.83 },
    ]);
    setAngioBranchPts([
      { x: w * 0.55, y: h * 0.39 },
      { x: w * 0.66, y: h * 0.46 },
      { x: w * 0.75, y: h * 0.56 },
    ]);
    setAngioTool('vessel');
  };

  const handleLoadSample = async (
    sampleFile: string,
    autoQuickTrace = false,
    baseDir: 'sample-imports' | 'ct-volumes' = 'sample-imports'
  ) => {
    setImportBusy(true);
    setImportError(null);
    try {
      const resp = await fetch(`./${baseDir}/${sampleFile}`);
      if (!resp.ok) throw new Error(`Sample file ${sampleFile} not found (${resp.status}).`);
      const blob = await resp.blob();
      const file = new File([blob], sampleFile, { type: blob.type || 'application/octet-stream' });
      await processImportedFiles([file]);
      if (autoQuickTrace) applyQuickDemoAngioTrace();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to load sample.');
      setImportBusy(false);
    }
  };

  const handleAngioCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * angioDims.w;
    const y = ((e.clientY - rect.top) / rect.height) * angioDims.h;
    if (angioTool === 'caliper') {
      setAngioCaliper((prev) => {
        const next = prev.length >= 2 ? [{ x, y }] : [...prev, { x, y }];
        if (next.length === 2) setAngioTool('vessel');
        return next;
      });
    } else if (angioTool === 'vessel') {
      setAngioVesselPts((prev) => [...prev, { x, y }]);
    } else {
      setAngioBranchPts((prev) => [...prev, { x, y }]);
    }
  };

  const handleDownloadJson = () => {
    if (!activeBuiltCase) return;
    const exportable: CardiacCase = {
      ...activeBuiltCase,
      inlineSegMask: undefined,
      inlineMprNiiGzBytes: undefined,
    };
    const json = exportCasePackageJson(exportable);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeBuiltCase.patientProfile?.caseCode ?? activeBuiltCase.id}.corovist.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1200);
  };

  if (!open) return null;

  const ann = activeBuiltCase?.lesionAnnotation;
  const maxContrastMl = computeContrastBudgetMl(draft.egfrMlMin);
  const fieldCls = 'cv-input !h-8 w-full !px-2.5 !text-12';

  return (
    <div
      className="cv-scrim cv-fade fixed inset-0 z-50 flex items-center justify-center p-3 select-none"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Import a scan or build a case"
        className="cv-popover cv-rise flex h-[690px] max-h-[90vh] w-[1060px] max-w-[95vw] flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <h2 className="cv-title truncate text-16">Import a scan or build a case</h2>
            {ctaCloudResult || ctaSegBusy === 'cloud' ? (
              <Chip tone="info" icon={<Cloud className="h-3 w-3" />}>
                Cloud AI (De-identified · Zero retention)
              </Chip>
            ) : (
              <Chip tone="accent" icon={<Lock className="h-3 w-3" />}>
                100% Local · No PHI upload
              </Chip>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Segmented
              ariaLabel="Import or build mode"
              size="sm"
              value={tab}
              options={MODAL_TABS}
              onChange={setTab}
            />
            <IconButton label="Close (Esc)" onClick={onClose}>
              <X className="h-4 w-4" />
            </IconButton>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {tab === 'import' ? (
            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
              {/* Dropzone + 5 One-Click Real Clinical Samples */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    void processImportedFiles(e.dataTransfer.files);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={cx(
                    'flex min-w-[260px] flex-1 cursor-pointer items-center gap-3 rounded-control border border-dashed px-3.5 py-2 transition-colors',
                    dragging
                      ? 'border-accent bg-accent/10'
                      : 'border-line-strong bg-surface-2 hover:border-accent/80'
                  )}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".vtp,.vtk,.stl,.obj,.nii,.nii.gz,.gz,.nrrd,.dcm,.png,.jpg,.jpeg,.webp,.json"
                    onChange={(e) => void processImportedFiles(e.target.files)}
                    className="hidden"
                  />
                  {importBusy ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" />
                  ) : (
                    <FileUp className="h-4 w-4 shrink-0 text-accent" />
                  )}
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-13 font-medium text-ink-1">
                      {importFileName
                        ? `Loaded: ${importFileName}`
                        : 'Drop or choose local patient scans'}
                    </div>
                    <div className="truncate text-11 text-ink-3">
                      .nii.gz · .nrrd · .dcm · .vtp / .vtk / .stl / .obj · 2D angio .png/.jpg · .corovist.json
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="hidden font-mono text-11 uppercase text-ink-3 xl:inline">
                    Samples:
                  </span>
                  <Button
                    size="sm"
                    variant="on"
                    disabled={importBusy}
                    onClick={() =>
                      void handleLoadSample('cta_cardio_real.nii.gz', false, 'ct-volumes')
                    }
                    title="Load genuine full-thorax 3D Cardiac CTA (3D Slicer BSD) with instant segmentation"
                  >
                    Real CT (CTA)
                  </Button>
                  <Button
                    size="sm"
                    disabled={importBusy}
                    onClick={() => void handleLoadSample('asoca_0249_coronary_centerline.vtp')}
                  >
                    ASOCA .vtp
                  </Button>
                  <Button
                    size="sm"
                    disabled={importBusy}
                    onClick={() => void handleLoadSample('sample_cardiac_cta_slab.nii.gz')}
                  >
                    CTA .nii.gz
                  </Button>
                  <Button
                    size="sm"
                    disabled={importBusy}
                    onClick={() => void handleLoadSample('arcade_real_angio_frame.png', true)}
                  >
                    ARCADE .png
                  </Button>
                  <Button
                    size="sm"
                    disabled={importBusy}
                    onClick={() => void handleLoadSample('tomorrow_lad_bifurcation.corovist.json')}
                  >
                    .corovist.json
                  </Button>
                </div>
              </div>

              {importError ? (
                <div className="shrink-0 rounded-control border border-danger/50 bg-danger/10 px-3 py-2 text-12 text-danger">
                  {importError}
                </div>
              ) : null}

              {/* Active Import Workspace */}
              <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
                {importMode === 'idle' ? (
                  <div className="cv-inset flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                    <Layers className="h-8 w-8 text-accent" />
                    <div className="max-w-lg space-y-1.5">
                      <div className="text-16 font-semibold text-ink-1">
                        Import a Cardiac CT, 3D Vessel Mesh, or 2D Angiogram
                      </div>
                      <p className="m-0 text-13 leading-relaxed text-ink-2">
                        File parsing runs directly in your browser with zero PHI upload. Drop a
                        patient file above, try one of the 5 clinical samples, or open the{' '}
                        <button
                          type="button"
                          onClick={() => setTab('builder')}
                          className="cv-link cursor-pointer border-0 bg-transparent p-0"
                        >
                          60-second case builder
                        </button>
                        .
                      </p>
                    </div>
                  </div>
                ) : importMode === 'mesh' && parsedMesh ? (
                  <>
                    <div className="cv-inset w-[332px] shrink-0 space-y-3 overflow-y-auto p-3.5 text-12">
                      <SectionLabel
                        right={
                          <span className="font-mono text-11 text-accent">
                            {parsedMesh.sourceFormat} · {parsedMesh.vertexCount} pts
                          </span>
                        }
                      >
                        3D Mesh / Centerline
                      </SectionLabel>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className="text-11 text-ink-3">Case code</span>
                          <input
                            type="text"
                            value={draft.caseCode}
                            onChange={(e) => setDraft((p) => ({ ...p, caseCode: e.target.value }))}
                            className={cx(fieldCls, 'font-mono')}
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-11 text-ink-3">Coronary tree</span>
                          <select
                            value={meshTargetSys}
                            onChange={(e) => setMeshTargetSys(e.target.value as 'LCA' | 'RCA')}
                            className={fieldCls}
                          >
                            <option value="LCA">Left System (LM/LAD/LCx)</option>
                            <option value="RCA">Right System (RCA)</option>
                          </select>
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="mb-1 text-11 text-ink-3">
                            Units (auto: {parsedMesh.detectedUnit})
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {(['auto', 'mm', 'cm'] as const).map((u) => (
                              <Button
                                key={u}
                                size="sm"
                                variant={meshUnit === u ? 'on' : 'secondary'}
                                onClick={() => setMeshUnit(u)}
                                className="!px-1 uppercase"
                              >
                                {u}
                              </Button>
                            ))}
                          </div>
                        </div>
                        <div>
                          <div className="mb-1 text-11 text-ink-3">
                            Axes (auto: {parsedMesh.detectedOrientation.toUpperCase()})
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {(['auto', 'lps', 'ras'] as const).map((o) => (
                              <Button
                                key={o}
                                size="sm"
                                variant={meshOrient === o ? 'on' : 'secondary'}
                                onClick={() => setMeshOrient(o)}
                                className="!px-1 uppercase"
                              >
                                {o}
                              </Button>
                            ))}
                          </div>
                        </div>
                      </div>

                      <label className="block space-y-1">
                        <span className="text-11 text-ink-3">Target SCCT segment</span>
                        <select
                          value={draft.scctSegment}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              scctSegment: Number(e.target.value) as ScctSegmentNumber,
                            }))
                          }
                          className={fieldCls}
                        >
                          {SCCT_SEGMENTS_LIST.map((s) => (
                            <option key={s.segment} value={s.segment}>
                              Seg {s.segment} · {s.abbr} ({s.name})
                            </option>
                          ))}
                        </select>
                      </label>

                      <div className="space-y-1.5">
                        <div className="flex justify-between text-12">
                          <span className="text-ink-2">Lesion narrowing</span>
                          <span className="font-mono font-medium text-ink-1">
                            {draft.stenosisPct}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={40}
                          max={100}
                          value={draft.stenosisPct}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, stenosisPct: Number(e.target.value) }))
                          }
                          className="cv-slider"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex justify-between text-12">
                          <span className="text-ink-2">Calcium arc</span>
                          <span className="font-mono font-medium text-ink-1">
                            {draft.calcificationArcDeg}°
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={360}
                          step={15}
                          value={draft.calcificationArcDeg}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              calcificationArcDeg: Number(e.target.value),
                            }))
                          }
                          className="cv-slider"
                        />
                      </div>
                    </div>

                    <div className="cv-well flex min-w-0 flex-1 flex-col">
                      <div className="flex h-8 shrink-0 items-center justify-between border-b border-line/60 bg-surface-1 px-3 text-12">
                        <span className="font-medium text-ink-1">Imported 3D Coronary Preview</span>
                        <span className="font-mono text-11 text-accent">
                          {activeBuiltCase?.graph.orderedNodeIds.length ?? 0} nodes · Ready
                        </span>
                      </div>
                      <div className="relative min-h-0 flex-1">
                        {activeBuiltCase ? (
                          <BeatingHeart3D
                            cardiacCase={activeBuiltCase}
                            calloutPins={activeBuiltCase.calloutPins}
                            lesionAnnotation={activeBuiltCase.lesionAnnotation}
                            showScctLabels
                            showCalloutPins
                            compact
                            className="h-full w-full"
                          />
                        ) : null}
                      </div>
                    </div>
                  </>
                ) : importMode === 'cta' ? (
                  <>
                    <div className="cv-card flex min-w-0 flex-1 flex-col gap-2 overflow-hidden p-2.5">
                      {/* Dual Auto-Segmentation Bar */}
                      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <SectionLabel>Cardiac CT Segmentation</SectionLabel>
                          {ctaCloudResult ? (
                            <Chip tone="accent" className="truncate font-mono !text-11">
                              AI {ctaCloudResult.stats.device} ·{' '}
                              {ctaCloudResult.stats.elapsedSec.toFixed(1)}s ·{' '}
                              {ctaCloudResult.stats.lcaNodes + ctaCloudResult.stats.rcaNodes} nodes
                            </Chip>
                          ) : ctaLocalStats ? (
                            <Chip className="truncate font-mono !text-11">
                              Local · Heart {ctaLocalStats.heartVoxels} · Coro{' '}
                              {ctaLocalStats.coronaryVoxels} · Ca²⁺ {ctaLocalStats.calciumVoxels}
                            </Chip>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button
                            size="sm"
                            variant={ctaCloudResult ? 'on' : 'primary'}
                            disabled={ctaSegBusy !== 'idle'}
                            onClick={() => void handleRunCloudAutoSeg()}
                            icon={
                              ctaSegBusy === 'cloud' ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Cloud className="h-3.5 w-3.5" />
                              )
                            }
                            title="Run ephemeral de-identified TotalSegmentator + nnU-Net on loztop Cloud Run NVIDIA L4 GPU (zero retention)"
                          >
                            Cloud AI Auto-Segment (GPU)
                          </Button>
                          <Button
                            size="sm"
                            variant={!ctaCloudResult && ctaSegMask ? 'on' : 'secondary'}
                            disabled={!ctaVolume || ctaSegBusy !== 'idle'}
                            onClick={() =>
                              ctaVolume && applyLocalBrowserAutoSeg(ctaVolume, ctaTargetSys)
                            }
                            icon={<Cpu className="h-3.5 w-3.5" />}
                            title="Run fast 100% browser-local cardiac CT auto-segmentation (zero upload)"
                          >
                            Local Offline Auto-Segment
                          </Button>
                        </div>
                      </div>

                      {ctaSegBusy === 'cloud' && ctaSegStage ? (
                        <div className="flex shrink-0 items-center gap-2 rounded-control border border-info/50 bg-info/10 px-3 py-1.5 font-mono text-11 text-info">
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                          <span className="truncate">{ctaSegStage}</span>
                        </div>
                      ) : null}

                      {ctaSegNotice && ctaSegBusy === 'idle' ? (
                        <div className="flex shrink-0 items-center justify-between gap-2 rounded-control border border-warn/50 bg-warn/10 px-3 py-1.5 text-12 text-warn">
                          <span className="truncate">{ctaSegNotice}</span>
                          {ctaVolume ? (
                            <Button
                              size="sm"
                              onClick={() => applyLocalBrowserAutoSeg(ctaVolume, ctaTargetSys)}
                            >
                              Run Local Offline
                            </Button>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="cv-well min-h-0 flex-1">
                        {ctaVolume ? (
                          <RealCtMprViewer
                            cardiacCase={activeBuiltCase}
                            volume={ctaVolume}
                            inlineSegMask={ctaSegMask}
                            label={importFileName || 'Uploaded Cardiac CT'}
                            layout="compact-row"
                            visibleLabels={ctaVisibleLabels}
                            onToggleLabel={(id) =>
                              setCtaVisibleLabels((prev) => ({ ...prev, [id]: !prev[id] }))
                            }
                            showSegOverlay={ctaShowSegOverlay}
                            onToggleSegOverlay={() => setCtaShowSegOverlay((v) => !v)}
                            segOpacity={ctaSegOpacity}
                            onChangeSegOpacity={setCtaSegOpacity}
                            windowPreset={ctaWindowPreset}
                            onChangeWindowPreset={setCtaWindowPreset}
                            waypointsMm={ctaCloudResult ? undefined : ctaWaypoints}
                            onAddWaypointMm={
                              ctaCloudResult
                                ? undefined
                                : (pt) => setCtaWaypoints((prev) => [...prev, pt])
                            }
                            onSliceMmChange={setCtaSlicePlanesMm}
                          />
                        ) : (
                          <div className="flex h-full flex-col items-center justify-center gap-2 p-5 text-center text-ink-2">
                            <Cloud className="h-6 w-6 text-info" />
                            <div className="text-13 font-semibold text-ink-1">
                              {importFileName} ready for Cloud AI Auto-Segment (GPU)
                            </div>
                            <p className="m-0 max-w-md text-12 text-ink-3">
                              Click <strong>Cloud AI Auto-Segment (GPU)</strong> above to segment
                              heart chambers, aorta, coronaries, and calcium on NVIDIA L4.
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center justify-between gap-2 text-11 text-ink-3">
                        <span className="truncate">
                          {ctaCloudResult
                            ? 'Inspect the AI segmentation mask and 3D heart, then save or launch.'
                            : `Click MPR slices to refine centerline (${ctaWaypoints.length} pts · min 3) or pick target tree:`}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {ctaVolume && !ctaCloudResult ? (
                            <>
                              <Button
                                size="sm"
                                icon={<Wand2 className="h-3 w-3" />}
                                onClick={() =>
                                  setCtaWaypoints(autoSeedHighHuWaypoints(ctaVolume, ctaTargetSys))
                                }
                                title="Re-seed curved coronary waypoints from high-HU tubular voxels"
                              >
                                Auto-Seed
                              </Button>
                              <IconButton
                                label="Clear manual waypoints"
                                size="sm"
                                variant="secondary"
                                onClick={() => setCtaWaypoints([])}
                              >
                                <RotateCcw className="h-3 w-3" />
                              </IconButton>
                            </>
                          ) : null}
                          <select
                            value={ctaTargetSys}
                            onChange={(e) => {
                              const nextSys = e.target.value as 'LCA' | 'RCA';
                              setCtaTargetSys(nextSys);
                              if (ctaVolume && !ctaCloudResult) {
                                applyLocalBrowserAutoSeg(ctaVolume, nextSys);
                              }
                            }}
                            className="cv-input !h-7 !px-2 !text-11"
                          >
                            <option value="LCA">LCA Target</option>
                            <option value="RCA">RCA Target</option>
                          </select>
                        </div>
                      </div>
                    </div>

                    <div className="cv-well flex w-[308px] shrink-0 flex-col">
                      <div className="flex h-8 shrink-0 items-center justify-between border-b border-line/60 bg-surface-1 px-3 text-12">
                        <span className="font-medium text-ink-1">
                          {ctaCloudResult ? 'Cloud AI 3D Heart' : 'Extracted 3D Heart'}
                        </span>
                        <span className="font-mono text-11 text-accent">
                          {activeBuiltCase
                            ? `${activeBuiltCase.initialLesion.referenceDiameterMm} mm RVD`
                            : 'Need ≥ 3 pts'}
                        </span>
                      </div>
                      <div className="relative min-h-0 flex-1">
                        {activeBuiltCase ? (
                          <BeatingHeart3D
                            cardiacCase={activeBuiltCase}
                            calloutPins={activeBuiltCase.calloutPins}
                            lesionAnnotation={activeBuiltCase.lesionAnnotation}
                            anatomyMeshUrl={activeBuiltCase.ctAnatomyMeshUrl}
                            inlineAnatomyMeshes={activeBuiltCase.inlineAnatomyMeshes}
                            visibleAnatomyParts={ctaVisibleAnatomyParts}
                            mprSlicePlanesMm={ctaSlicePlanesMm}
                            showScctLabels
                            showCalloutPins
                            compact
                            className="h-full w-full"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center p-4 text-center text-12 text-ink-3">
                            Run Cloud AI or Local Offline Auto-Segment, or place ≥ 3 centerline
                            points on the CT slices.
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                ) : importMode === 'angio' && angioDataUrl ? (
                  <>
                    <div className="cv-card flex w-[384px] shrink-0 flex-col gap-2 overflow-hidden p-3">
                      <div className="flex shrink-0 items-center justify-between gap-2">
                        <SectionLabel>2D QCA Caliper &amp; Trace</SectionLabel>
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="on"
                            icon={<Sparkles className="h-3 w-3" />}
                            onClick={applyQuickDemoAngioTrace}
                          >
                            Quick Demo Trace
                          </Button>
                          <IconButton
                            label="Reset trace"
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setAngioCaliper([]);
                              setAngioVesselPts([]);
                              setAngioBranchPts([]);
                              setAngioTool('caliper');
                            }}
                          >
                            <RotateCcw className="h-3 w-3" />
                          </IconButton>
                        </div>
                      </div>

                      <div className="grid shrink-0 grid-cols-3 gap-1.5">
                        {(
                          [
                            ['caliper', `1. Caliper (${angioCaliper.length}/2)`],
                            ['vessel', `2. Vessel (${angioVesselPts.length})`],
                            ['branch', `3. Branch (${angioBranchPts.length})`],
                          ] as const
                        ).map(([toolId, lbl]) => (
                          <Button
                            key={toolId}
                            size="sm"
                            variant={angioTool === toolId ? 'on' : 'secondary'}
                            icon={<Crosshair className="h-3 w-3" />}
                            onClick={() => setAngioTool(toolId)}
                            className="!px-1.5 !text-11"
                          >
                            {lbl}
                          </Button>
                        ))}
                      </div>

                      <div className="cv-well min-h-0 flex-1">
                        <canvas
                          ref={angioCanvasRef}
                          width={360}
                          height={250}
                          onClick={handleAngioCanvasClick}
                          className="h-full w-full cursor-crosshair object-contain"
                        />
                      </div>

                      <div className="grid shrink-0 grid-cols-3 gap-1.5">
                        <select
                          value={angioViewId}
                          onChange={(e) => setAngioViewId(e.target.value)}
                          className="cv-input !h-7 !px-2 !text-11"
                        >
                          {CARDIAC_WORKING_VIEWS.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.shortLabel}
                            </option>
                          ))}
                        </select>
                        <select
                          value={angioFrench}
                          onChange={(e) => setAngioFrench(Number(e.target.value) as 5 | 6 | 7)}
                          className="cv-input !h-7 !px-2 font-mono !text-11"
                        >
                          <option value={5}>5F (1.67 mm)</option>
                          <option value={6}>6F (2.00 mm)</option>
                          <option value={7}>7F (2.33 mm)</option>
                        </select>
                        <select
                          value={angioTargetSys}
                          onChange={(e) => setAngioTargetSys(e.target.value as 'LCA' | 'RCA')}
                          className="cv-input !h-7 !px-2 !text-11"
                        >
                          <option value="LCA">LCA</option>
                          <option value="RCA">RCA</option>
                        </select>
                      </div>
                    </div>

                    <div className="cv-well flex min-w-0 flex-1 flex-col">
                      <div className="flex h-8 shrink-0 items-center justify-between border-b border-line/60 bg-surface-1 px-3 text-12">
                        <span className="font-medium text-ink-1">3D Epicardial Unprojection</span>
                        <span className="font-mono text-11 text-accent">
                          {angioTraceResult
                            ? `${angioTraceResult.mmPerPx} mm/px · L ${angioTraceResult.lesionLengthMm} mm`
                            : 'Place 2 caliper + ≥3 vessel pts'}
                        </span>
                      </div>
                      <div className="relative min-h-0 flex-1">
                        {activeBuiltCase ? (
                          <BeatingHeart3D
                            cardiacCase={activeBuiltCase}
                            calloutPins={activeBuiltCase.calloutPins}
                            lesionAnnotation={activeBuiltCase.lesionAnnotation}
                            showScctLabels
                            showCalloutPins
                            compact
                            className="h-full w-full"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center p-4 text-center text-12 text-ink-3">
                            Click 2 points across the guide catheter for QCA calibration, then trace
                            the coronary artery (or click Quick Demo Trace).
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                ) : importMode === 'package' && importedPackageCase ? (
                  <>
                    <div className="cv-inset w-[332px] shrink-0 space-y-2.5 p-4 text-12">
                      <div className="flex items-center gap-1.5 font-semibold text-accent">
                        <CheckCircle2 className="h-4 w-4" />
                        <span>CoroVIST Case Package Loaded</span>
                      </div>
                      <div className="text-14 font-semibold text-ink-1">
                        {importedPackageCase.title}
                      </div>
                      <p className="m-0 leading-relaxed text-ink-2">
                        {importedPackageCase.presentation}
                      </p>
                      <div className="space-y-1 border-t border-line pt-2.5 font-mono text-11 text-ink-2">
                        <div>
                          Target:{' '}
                          {importedPackageCase.lesionAnnotation?.scctLabel ??
                            importedPackageCase.targetVesselLabel}
                        </div>
                        <div>
                          Guide: {importedPackageCase.recommendedGuide} ·{' '}
                          {importedPackageCase.accessRoute}
                        </div>
                        <div>Nodes: {importedPackageCase.graph.orderedNodeIds.length}</div>
                      </div>
                    </div>
                    <div className="cv-well min-w-0 flex-1">
                      <BeatingHeart3D
                        cardiacCase={importedPackageCase}
                        calloutPins={importedPackageCase.calloutPins}
                        lesionAnnotation={importedPackageCase.lesionAnnotation}
                        showScctLabels
                        showCalloutPins
                        compact
                        className="h-full w-full"
                      />
                    </div>
                  </>
                ) : null}
              </div>
            </div>
          ) : (
            /* TAB 2: 60-SECOND CASE BUILDER */
            <div className="flex min-h-0 flex-1 gap-3 overflow-hidden p-4">
              <div className="min-w-0 flex-1 space-y-3 overflow-y-auto pr-1 text-12">
                {/* Step 1: Real Human Anatomy Template */}
                <div className="cv-inset space-y-2 p-3">
                  <SectionLabel>1. Real human anatomy template</SectionLabel>
                  <div className="grid grid-cols-4 gap-1.5">
                    {ANATOMY_TEMPLATES.map((tpl) => {
                      const active = draft.templateId === tpl.id && !draft.customGraph;
                      return (
                        <Button
                          key={tpl.id}
                          size="sm"
                          variant={active ? 'on' : 'secondary'}
                          title={`${tpl.label} — ${tpl.description}`}
                          className="!px-2 truncate"
                          onClick={() =>
                            setDraft((p) => {
                              const wasCloned = Boolean(
                                p.clonedFromCaseId || p.customRepositoryLabel || p.customGraph
                              );
                              const notesStillInitial =
                                initialDraft?.operatorNotes !== undefined &&
                                p.operatorNotes === initialDraft.operatorNotes;
                              return {
                                ...p,
                                templateId: tpl.id,
                                customGraph: undefined,
                                clonedFromCaseId: undefined,
                                customSourceKind: undefined,
                                customRepositoryLabel: undefined,
                                referenceAngioImageUrl: undefined,
                                customPins: undefined,
                                operatorNotes:
                                  wasCloned && notesStillInitial
                                    ? `Pre-op rehearsal built on ${tpl.label} real human anatomy template.`
                                    : p.operatorNotes,
                                recommendedGuide:
                                  tpl.id === 'shepherds_crook'
                                    ? '6F AL1'
                                    : tpl.id === 'post_cabg'
                                      ? '6F LIMA'
                                      : p.recommendedGuide,
                              };
                            })
                          }
                        >
                          {tpl.shortLabel}
                        </Button>
                      );
                    })}
                  </div>
                </div>

                {/* Step 2: Patient Profile & Kidney Contrast Limit */}
                <div className="cv-inset space-y-2.5 p-3">
                  <SectionLabel
                    right={
                      <span className="font-mono text-11 text-accent">
                        eGFR {draft.egfrMlMin} → Max {maxContrastMl} mL dye
                      </span>
                    }
                  >
                    2. Patient profile &amp; vitals
                  </SectionLabel>
                  <div className="grid grid-cols-4 gap-2">
                    <label className="space-y-1">
                      <span className="text-11 text-ink-3">Case code</span>
                      <input
                        type="text"
                        value={draft.caseCode}
                        onChange={(e) => setDraft((p) => ({ ...p, caseCode: e.target.value }))}
                        className={cx(fieldCls, 'font-mono')}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-11 text-ink-3">Age / Sex</span>
                      <div className="flex gap-1">
                        <input
                          type="number"
                          min={25}
                          max={95}
                          value={draft.patientAge}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, patientAge: Number(e.target.value) || 65 }))
                          }
                          className="cv-input !h-8 w-14 !px-2 font-mono !text-12"
                        />
                        <select
                          value={draft.patientSex}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, patientSex: e.target.value as 'M' | 'F' }))
                          }
                          className="cv-input !h-8 flex-1 !px-1.5 !text-12"
                        >
                          <option value="M">M</option>
                          <option value="F">F</option>
                        </select>
                      </div>
                    </label>
                    <label className="space-y-1">
                      <span className="text-11 text-ink-3">Access</span>
                      <select
                        value={draft.accessRoute}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            accessRoute: e.target.value as UpcomingCaseDraft['accessRoute'],
                          }))
                        }
                        className={fieldCls}
                      >
                        <option value="Right Radial (6F)">Right Radial 6F</option>
                        <option value="Right Femoral (6F)">Right Femoral 6F</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-11 text-ink-3">Guide catheter</span>
                      <select
                        value={draft.recommendedGuide ?? '6F EBU 3.5'}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            recommendedGuide: e.target.value as CardiacCase['recommendedGuide'],
                          }))
                        }
                        className={fieldCls}
                      >
                        <option value="6F EBU 3.5">6F EBU 3.5</option>
                        <option value="6F JL4">6F JL4</option>
                        <option value="6F JR4">6F JR4</option>
                        <option value="6F AL1">6F AL1</option>
                        <option value="6F LIMA">6F LIMA</option>
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-4 gap-2">
                    <label className="space-y-1">
                      <span className="text-11 text-ink-3">HR (bpm)</span>
                      <input
                        type="number"
                        min={45}
                        max={125}
                        value={draft.baselineHrBpm}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, baselineHrBpm: Number(e.target.value) || 72 }))
                        }
                        className={cx(fieldCls, 'font-mono')}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-11 text-ink-3">BP Sys / Dia</span>
                      <div className="flex gap-1">
                        <input
                          type="number"
                          min={85}
                          max={190}
                          value={draft.baselineBpSys}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              baselineBpSys: Number(e.target.value) || 126,
                            }))
                          }
                          className="cv-input !h-8 w-1/2 !px-1.5 font-mono !text-12"
                        />
                        <input
                          type="number"
                          min={50}
                          max={110}
                          value={draft.baselineBpDia}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              baselineBpDia: Number(e.target.value) || 76,
                            }))
                          }
                          className="cv-input !h-8 w-1/2 !px-1.5 font-mono !text-12"
                        />
                      </div>
                    </label>
                    <label className="space-y-1">
                      <span className="text-11 text-ink-3">LVEF (%)</span>
                      <input
                        type="number"
                        min={20}
                        max={70}
                        value={draft.lvefPct}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, lvefPct: Number(e.target.value) || 55 }))
                        }
                        className={cx(fieldCls, 'font-mono')}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-11 text-ink-3">eGFR (mL/min)</span>
                      <input
                        type="number"
                        min={15}
                        max={110}
                        value={draft.egfrMlMin}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, egfrMlMin: Number(e.target.value) || 55 }))
                        }
                        className={cx(fieldCls, 'font-mono')}
                      />
                    </label>
                  </div>
                </div>

                {/* Step 3: Target Lesion & Complexity */}
                <div className="cv-inset space-y-2.5 p-3">
                  <SectionLabel>3. Target narrowing &amp; complexity</SectionLabel>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-11 text-ink-3">SCCT segment (1–18)</span>
                      <select
                        value={draft.scctSegment}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            scctSegment: Number(e.target.value) as ScctSegmentNumber,
                          }))
                        }
                        className={fieldCls}
                      >
                        {SCCT_SEGMENTS_LIST.map((s) => (
                          <option key={s.segment} value={s.segment}>
                            Seg {s.segment} · {s.abbr} ({s.name})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-11 text-ink-3">Plaque type</span>
                      <select
                        value={draft.morphology}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            morphology: e.target.value as CoronaryLesionState['morphology'],
                          }))
                        }
                        className={fieldCls}
                      >
                        <option value="calcific_nodule">Calcific Nodule / Ring</option>
                        <option value="thrombotic_soft">Acute Thrombotic (ACS)</option>
                        <option value="fibro_lipid">Fibro-Lipid Plaque</option>
                        <option value="borderline_fibrous">Borderline Fibrous (Physiology)</option>
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-3 gap-x-4 gap-y-2.5">
                    <div>
                      <div className="mb-1 flex justify-between text-11">
                        <span className="text-ink-3">Narrowing %</span>
                        <span className="font-mono font-medium text-ink-1">
                          {draft.stenosisPct}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={40}
                        max={100}
                        value={draft.stenosisPct}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, stenosisPct: Number(e.target.value) }))
                        }
                        className="cv-slider"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-11">
                        <span className="text-ink-3">Length</span>
                        <span className="font-mono font-medium text-ink-1">
                          {draft.lengthMm} mm
                        </span>
                      </div>
                      <input
                        type="range"
                        min={8}
                        max={36}
                        value={draft.lengthMm}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, lengthMm: Number(e.target.value) }))
                        }
                        className="cv-slider"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-11">
                        <span className="text-ink-3">Ref Ø (RVD)</span>
                        <span className="font-mono font-medium text-ink-1">
                          {draft.rvdMm.toFixed(1)} mm
                        </span>
                      </div>
                      <input
                        type="range"
                        min={2.2}
                        max={4.5}
                        step={0.1}
                        value={draft.rvdMm}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, rvdMm: Number(e.target.value) }))
                        }
                        className="cv-slider"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-11">
                        <span className="text-ink-3">Ca²⁺ arc</span>
                        <span className="font-mono font-medium text-ink-1">
                          {draft.calcificationArcDeg}°
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={360}
                        step={15}
                        value={draft.calcificationArcDeg}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            calcificationArcDeg: Number(e.target.value),
                          }))
                        }
                        className="cv-slider"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-11">
                        <span className="text-ink-3">Ca²⁺ thickness</span>
                        <span className="font-mono font-medium text-ink-1">
                          {draft.calcificationThicknessMm.toFixed(1)} mm
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.2}
                        max={1.2}
                        step={0.1}
                        value={draft.calcificationThicknessMm}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            calcificationThicknessMm: Number(e.target.value),
                          }))
                        }
                        className="cv-slider"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-11">
                        <span className="text-ink-3">Thrombus</span>
                        <span className="font-mono font-medium text-ink-1">
                          {Math.round(draft.thrombusBurden * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={draft.thrombusBurden}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, thrombusBurden: Number(e.target.value) }))
                        }
                        className="cv-slider"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-12 text-ink-1">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.isBifurcation)}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, isBifurcation: e.target.checked }))
                        }
                      />
                      <span>Branch fork (Bifurcation)</span>
                    </label>
                    {draft.isBifurcation ? (
                      <select
                        value={draft.medinaClass ?? '1,1,0'}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, medinaClass: e.target.value as MedinaClass }))
                        }
                        className="cv-input !h-7 !px-2 font-mono !text-11"
                      >
                        {(
                          ['1,1,1', '1,1,0', '1,0,1', '0,1,1', '0,1,0', '0,0,1'] as MedinaClass[]
                        ).map((m) => (
                          <option key={m} value={m}>
                            Medina {m}
                          </option>
                        ))}
                      </select>
                    ) : null}

                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-12 text-ink-1">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.isCto)}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            isCto: e.target.checked,
                            stenosisPct: e.target.checked ? 100 : p.stenosisPct,
                          }))
                        }
                      />
                      <span>Chronic 100% occlusion (CTO)</span>
                    </label>
                    {draft.isCto ? (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-12 text-ink-2">
                        <input
                          type="checkbox"
                          checked={Boolean(draft.ctoBluntStump)}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, ctoBluntStump: e.target.checked }))
                          }
                        />
                        <span>Blunt proximal cap</span>
                      </label>
                    ) : null}
                  </div>
                </div>

                {/* Step 4: Schedule & Notes */}
                <div className="cv-inset grid grid-cols-[1fr_1.6fr] gap-2 p-3">
                  <label className="space-y-1">
                    <span className="text-11 text-ink-3">Schedule slot</span>
                    <input
                      type="text"
                      value={draft.scheduledAtLabel ?? ''}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, scheduledAtLabel: e.target.value }))
                      }
                      placeholder="Tomorrow 08:30 · Lab 2"
                      className={fieldCls}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-11 text-ink-3">Strategy notes</span>
                    <input
                      type="text"
                      value={draft.operatorNotes ?? ''}
                      onChange={(e) => setDraft((p) => ({ ...p, operatorNotes: e.target.value }))}
                      placeholder="Key procedural strategy and hazards…"
                      className={fieldCls}
                    />
                  </label>
                </div>
              </div>

              {/* Right Live 3D Preview & Auto-Computed Scores */}
              <div className="flex min-h-0 w-[372px] shrink-0 flex-col gap-2.5">
                <div className="cv-well flex min-h-0 flex-1 flex-col">
                  <div className="flex h-8 shrink-0 items-center justify-between border-b border-line/60 bg-surface-1 px-3 text-12">
                    <span className="inline-flex items-center gap-1.5 font-medium text-ink-1">
                      <HeartPulse className="h-3.5 w-3.5 text-accent" />
                      Live 3D Preview
                    </span>
                    <span className="font-mono text-11 text-ink-3">
                      {ann?.scctLabel ?? 'Seg 7 mLAD'}
                    </span>
                  </div>
                  <div className="relative min-h-0 flex-1">
                    {activeBuiltCase ? (
                      <BeatingHeart3D
                        cardiacCase={activeBuiltCase}
                        calloutPins={activeBuiltCase.calloutPins}
                        lesionAnnotation={activeBuiltCase.lesionAnnotation}
                        showScctLabels
                        showCalloutPins
                        compact
                        className="h-full w-full"
                      />
                    ) : null}
                  </div>
                </div>

                <div className="cv-inset shrink-0 space-y-1.5 p-3 font-mono text-11">
                  <div className="flex items-center justify-between">
                    <span className="text-ink-3">SYNTAX I</span>
                    <span className="font-semibold text-ink-1">
                      {ann ? `${ann.syntax.totalScore} · ${ann.syntax.tier}` : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-ink-3">Fujino Ca²⁺ / Class</span>
                    <span className="font-semibold text-warn">
                      {ann ? `${ann.fujinoCalciumScore}/4 · Type ${ann.accAhaClass}` : '—'}
                    </span>
                  </div>
                  {ann?.jCto ? (
                    <div className="flex items-center justify-between">
                      <span className="text-ink-3">J-CTO</span>
                      <span className="font-semibold text-danger">
                        {ann.jCto.totalScore}/5 ({ann.jCto.difficulty})
                      </span>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between">
                    <span className="text-ink-3">Est. iFR / FFR</span>
                    <span className="font-semibold text-info">
                      {ann?.baselineExpectedIfr?.toFixed(2)} / {ann?.baselineExpectedFfr?.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-ink-3">Optimal view</span>
                    <span className="text-ink-1">
                      {activeBuiltCase?.defaultView.viewName ?? 'RAO Cran'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-ink-3">Recommended device</span>
                    <span className="font-semibold text-accent">
                      {activeBuiltCase?.recommendedStentLabel ?? '—'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Shared Modal Footer */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line px-5 py-3">
          <Button
            variant="ghost"
            size="sm"
            disabled={!activeBuiltCase}
            icon={<Download className="h-3.5 w-3.5" />}
            onClick={handleDownloadJson}
          >
            Export .corovist.json
          </Button>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              disabled={!activeBuiltCase}
              icon={<Save className="h-4 w-4" />}
              onClick={() => activeBuiltCase && onSaveCase(activeBuiltCase, false)}
            >
              Save to cases
            </Button>
            <Button
              variant="primary"
              disabled={!activeBuiltCase}
              icon={<Play className="h-4 w-4" />}
              onClick={() => activeBuiltCase && onSaveCase(activeBuiltCase, true)}
            >
              Save &amp; start case
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
