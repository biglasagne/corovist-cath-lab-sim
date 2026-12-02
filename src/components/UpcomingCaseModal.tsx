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

export interface UpcomingCaseModalProps {
  open: boolean;
  initialTab: 'import' | 'builder';
  initialDraft?: UpcomingCaseDraft;
  onClose: () => void;
  onSaveCase: (upcomingCase: CardiacCase, launchImmediately: boolean) => void;
}

type ImportMode = 'idle' | 'mesh' | 'cta' | 'angio' | 'package';
type AngioTool = 'caliper' | 'vessel' | 'branch';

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
 * from a Cardiac CTA slab using connected-component coronary vesselness filtering:
 *   - Strict iodinated coronary contrast window [260, 560] HU (excludes myocardium <200 & spine bone >600 HU)
 *   - Pericardial cardiac ROI (excludes anterior sternum & posterior vertebral body)
 *   - Compact tubular cross-section filter (1..24 voxels, rejects ascending aorta & LV/LA chambers)
 *   - Slice-to-slice continuous 3D chain linking selecting the longest smooth coronary trunk
 */
function autoSeedHighHuWaypoints(
  volume: CardiacCtaVolume,
  targetSystem: 'LCA' | 'RCA' = 'LCA'
): Vec3[] {
  const [nx, ny, nz] = volume.dims;
  const [sx, sy, sz] = volume.spacingMm;
  const [ox, oy, oz] = volume.originMm;
  const cx = ox + (nx - 1) * 0.5 * sx;
  const cy = oy + (ny - 1) * 0.5 * sy;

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

          // 8-connected BFS within pericardial ROI & coronary contrast HU band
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

          // Reject broad contrast pools (ascending aorta / chambers > 24 voxels)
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
      if (bestTrack) {
        bestTrack.push(blob);
      } else {
        tracks.push([blob]);
      }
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

  // Fallback anatomical epicardial trajectory inside volume bounds
  const sideSign = targetSystem === 'RCA' ? -1 : 1;
  return [0.78, 0.7, 0.62, 0.54, 0.45, 0.36, 0.28].map((zf, idx) => ({
    x: cx + sideSign * (12 + idx * 2.8),
    y: cy - 12 - idx * 2.2,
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

  // Sync modal state whenever opened
  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setDraft(initialDraft ? { ...initialDraft } : createDefaultDraft());
    setImportError(null);
    if (initialTab === 'builder') {
      setImportMode('idle');
    }
  }, [open, initialTab, initialDraft]);

  // Esc closes modal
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

  // Draw Mode A3 2D Angiogram canvas with caliper + traced centerline + side branch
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
      if (img) {
        ctx.drawImage(img, 0, 0, cw, ch);
      }

      const sx = cw / Math.max(1, angioDims.w);
      const sy = ch / Math.max(1, angioDims.h);

      // Caliper line (amber)
      if (angioCaliper.length > 0) {
        ctx.strokeStyle = '#f5ce7a';
        ctx.fillStyle = '#f5ce7a';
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

      // Main traced vessel (cyan) + lesion midpoint highlight (red)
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
          ctx.fillStyle = isMid ? '#ef4444' : '#38bdf8';
          ctx.beginPath();
          ctx.arc(p.x * sx, p.y * sy, isMid ? 3.8 : 2.8, 0, Math.PI * 2);
          ctx.fill();
        });
      }

      // Optional side branch (emerald)
      if (angioBranchPts.length > 0) {
        ctx.strokeStyle = '#4ade80';
        ctx.fillStyle = '#4ade80';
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

  // Build live preview CardiacCase for Mode B (60-Second Builder) OR active Mode A import!
  const angioTraceResult = useMemo(() => {
    if (importMode !== 'angio' || angioCaliper.length < 2 || angioVesselPts.length < 3) return null;
    const view =
      CARDIAC_WORKING_VIEWS.find((v) => v.id === angioViewId) ?? CARDIAC_WORKING_VIEWS[1];
    const startIdx = Math.max(1, Math.floor(angioVesselPts.length * 0.35));
    const endIdx = Math.min(angioVesselPts.length - 1, Math.max(startIdx + 1, Math.ceil(angioVesselPts.length * 0.65)));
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

  const applyLocalBrowserAutoSeg = (
    vol: CardiacCtaVolume,
    sys: 'LCA' | 'RCA'
  ) => {
    setCtaSegBusy('local');
    setCtaSegNotice(null);
    setCtaCloudResult(null);
    setCtaAnatomyMeshes(null);
    try {
      const res = runLocalBrowserAutoSegmentation(vol, sys);
      setCtaSegMask(res.segMask);
      setCtaLocalStats(res.stats);
      setCtaShowSegOverlay(true);
      // Use tubular connected-component tracker on compact slabs, local auto-seg waypoints on full-thorax volumes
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
        'Cloud AI Auto-Segment requires a NIfTI (.nii/.nii.gz) or NRRD (.nrrd) file. Use Local Offline Auto-Segment for multi-file DICOM.'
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
        `Cloud Run unavailable or cold-starting (${msg}). You can continue immediately with 100% Local Offline Auto-Segment.`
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

      if (lower.endsWith('.vtp') || lower.endsWith('.vtk') || lower.endsWith('.obj') || lower.endsWith('.stl')) {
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
          'NRRD volume staged. Click "Cloud AI Auto-Segment" to segment on loztop Cloud Run (NVIDIA L4) and build 3D meshes + MPR.'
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

      if (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.webp')) {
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
        `Unsupported format "${first.name}". Supported: .vtp, .vtk, .stl, .obj, .nii.gz, .dcm, .png, .jpg, .corovist.json.`
      );
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to parse selected file.');
    } finally {
      setImportBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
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
      if (autoQuickTrace) {
        applyQuickDemoAngioTrace();
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to load sample.');
      setImportBusy(false);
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

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2.5 select-none"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Practice Your Upcoming Case"
        className="w-[1020px] max-w-[94vw] h-[660px] max-h-[88vh] flex flex-col rounded-lg bg-[#11161f] border border-[#324156] shadow-[0_24px_64px_rgba(0,0,0,0.8)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 py-2 border-b border-[#243041] flex items-center justify-between gap-3 shrink-0 bg-[#0d121a]">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="text-[14px] font-semibold text-slate-50 truncate">
              Practice Your Upcoming Case
            </h2>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-mono font-semibold shrink-0 ${
                ctaCloudResult || ctaSegBusy === 'cloud'
                  ? 'border-[#38bdf8]/60 bg-[#0e2638] text-[#bae6fd]'
                  : 'border-[#2d936c]/60 bg-[#0f2920] text-[#8ee5be]'
              }`}
            >
              {ctaCloudResult || ctaSegBusy === 'cloud' ? (
                <>
                  <Cloud className="w-2.5 h-2.5" />
                  Cloud AI (De-identified · Zero Retention)
                </>
              ) : (
                <>
                  <Lock className="w-2.5 h-2.5" />
                  Local Only · Zero PHI Upload
                </>
              )}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center bg-[#080c12] border border-[#243041] rounded-md p-0.5">
              <button
                type="button"
                onClick={() => setTab('import')}
                className={`px-2.5 h-7 rounded-[4px] text-[11.5px] font-semibold transition-colors ${
                  tab === 'import' ? 'bg-[#2166b8] text-white' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Import Patient Files
              </button>
              <button
                type="button"
                onClick={() => setTab('builder')}
                className={`px-2.5 h-7 rounded-[4px] text-[11.5px] font-semibold transition-colors ${
                  tab === 'builder' ? 'bg-[#2166b8] text-white' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                60-Second Case Builder
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-[#1b2230]"
              title="Close (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {tab === 'import' ? (
            <div className="flex-1 min-h-0 flex flex-col p-3 gap-2.5 overflow-hidden">
              {/* Top Dropzone + 4 One-Click Real Samples Strip */}
              <div className="flex items-center justify-between gap-2.5 shrink-0">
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
                  className={`flex-1 rounded-md border border-dashed px-3 py-2 cursor-pointer flex items-center gap-2.5 transition-colors ${
                    dragging
                      ? 'border-[#468ad4] bg-[#163352]/60'
                      : 'border-[#324156] bg-[#0b1017] hover:border-[#468ad4]'
                  }`}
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
                    <Loader2 className="w-4 h-4 animate-spin text-[#93c5fd] shrink-0" />
                  ) : (
                    <FileUp className="w-4 h-4 text-[#93c5fd] shrink-0" />
                  )}
                  <div className="min-w-0 leading-tight">
                    <div className="text-[11.5px] font-semibold text-slate-100 truncate">
                      {importFileName ? `Loaded: ${importFileName}` : 'Drop or select local patient files'}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      .nii.gz · .nrrd · .dcm · .vtp/.vtk/.stl/.obj · 2D angio .png/.jpg · .corovist.json
                    </div>
                  </div>
                </div>

                {/* 5 One-Click Real Sample Buttons */}
                <div className="flex items-center gap-1 shrink-0">
                  <span className="hidden xl:inline text-[9.5px] font-mono uppercase text-slate-500 mr-0.5">
                    Try:
                  </span>
                  <button
                    type="button"
                    disabled={importBusy}
                    onClick={() => void handleLoadSample('cta_cardio_real.nii.gz', false, 'ct-volumes')}
                    title="Load genuine real human full-thorax 3D Cardiac CTA (3D Slicer BSD) with instant auto-segmentation"
                    className="hosp-btn hosp-btn-active h-7 px-2 text-[10.5px]"
                  >
                    Real CT (CTA)
                  </button>
                  <button
                    type="button"
                    disabled={importBusy}
                    onClick={() => void handleLoadSample('asoca_0249_coronary_centerline.vtp')}
                    className="hosp-btn h-7 px-2 text-[10.5px]"
                  >
                    ASOCA .vtp
                  </button>
                  <button
                    type="button"
                    disabled={importBusy}
                    onClick={() => void handleLoadSample('sample_cardiac_cta_slab.nii.gz')}
                    className="hosp-btn h-7 px-2 text-[10.5px]"
                  >
                    CTA .nii.gz
                  </button>
                  <button
                    type="button"
                    disabled={importBusy}
                    onClick={() => void handleLoadSample('arcade_real_angio_frame.png', true)}
                    className="hosp-btn h-7 px-2 text-[10.5px]"
                  >
                    ARCADE .png
                  </button>
                  <button
                    type="button"
                    disabled={importBusy}
                    onClick={() => void handleLoadSample('tomorrow_lad_bifurcation.corovist.json')}
                    className="hosp-btn h-7 px-2 text-[10.5px]"
                  >
                    .corovist.json
                  </button>
                </div>
              </div>

              {importError && (
                <div className="px-3 py-1.5 rounded bg-[#2c1216] border border-[#cf4a4a]/60 text-[11px] text-[#fca5a5] shrink-0">
                  {importError}
                </div>
              )}

              {/* Active Import Workspace (A1 / A2 / A3 / Package / Idle) */}
              <div className="flex-1 min-h-0 flex gap-2.5 overflow-hidden">
                {importMode === 'idle' ? (
                  <div className="flex-1 rounded-md bg-[#0b1017] border border-[#243041] p-5 flex flex-col items-center justify-center text-center gap-3">
                    <Layers className="w-8 h-8 text-[#468ad4]" />
                    <div className="max-w-lg space-y-1">
                      <div className="text-[13.5px] font-semibold text-slate-100">
                        Import Real Coronary Geometry, Cardiac CTA, or Diagnostic Angiogram
                      </div>
                      <p className="text-[11.5px] text-slate-400 leading-relaxed">
                        All file parsing runs 100% inside your browser memory (zero network upload). Pick any local file above, click one of the 4 bundled real clinical samples, or switch to the{' '}
                        <button
                          type="button"
                          onClick={() => setTab('builder')}
                          className="text-[#93c5fd] underline underline-offset-2 font-semibold"
                        >
                          60-Second Case Builder
                        </button>
                        .
                      </p>
                    </div>
                  </div>
                ) : importMode === 'mesh' && parsedMesh ? (
                  <>
                    <div className="w-[330px] shrink-0 rounded-md bg-[#0b1017] border border-[#243041] p-2.5 overflow-y-auto space-y-2.5 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="hosp-zone-label">A1 · 3D Mesh / Centerline</span>
                        <span className="font-mono text-[10px] text-[#8ee5be]">
                          {parsedMesh.sourceFormat} · {parsedMesh.vertexCount} pts
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">Case Code</span>
                          <input
                            type="text"
                            value={draft.caseCode}
                            onChange={(e) => setDraft((p) => ({ ...p, caseCode: e.target.value }))}
                            className="w-full h-7 px-2 rounded bg-[#111722] border border-[#2c384b] text-slate-100 font-mono text-[11px]"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">Coronary Tree</span>
                          <select
                            value={meshTargetSys}
                            onChange={(e) => setMeshTargetSys(e.target.value as 'LCA' | 'RCA')}
                            className="w-full h-7 px-2 rounded bg-[#111722] border border-[#2c384b] text-slate-100 text-[11px]"
                          >
                            <option value="LCA">Left System (LM/LAD/LCx)</option>
                            <option value="RCA">Right System (RCA)</option>
                          </select>
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="text-[10px] text-slate-400 mb-1">
                            Units (auto: {parsedMesh.detectedUnit})
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {(['auto', 'mm', 'cm'] as const).map((u) => (
                              <button
                                key={u}
                                type="button"
                                onClick={() => setMeshUnit(u)}
                                className={`hosp-btn h-6 text-[10px] uppercase ${
                                  meshUnit === u ? 'hosp-btn-active' : ''
                                }`}
                              >
                                {u}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-400 mb-1">
                            Axes (auto: {parsedMesh.detectedOrientation.toUpperCase()})
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {(['auto', 'lps', 'ras'] as const).map((o) => (
                              <button
                                key={o}
                                type="button"
                                onClick={() => setMeshOrient(o)}
                                className={`hosp-btn h-6 text-[10px] uppercase ${
                                  meshOrient === o ? 'hosp-btn-active' : ''
                                }`}
                              >
                                {o}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      <label className="block space-y-0.5">
                        <span className="text-[10px] text-slate-400">Target SCCT Segment</span>
                        <select
                          value={draft.scctSegment}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, scctSegment: Number(e.target.value) as ScctSegmentNumber }))
                          }
                          className="w-full h-7 px-2 rounded bg-[#111722] border border-[#2c384b] text-slate-100 text-[11px]"
                        >
                          {SCCT_SEGMENTS_LIST.map((s) => (
                            <option key={s.segment} value={s.segment}>
                              Seg {s.segment} · {s.abbr} ({s.name})
                            </option>
                          ))}
                        </select>
                      </label>

                      <div>
                        <div className="flex justify-between text-[10.5px]">
                          <span className="text-slate-400">Lesion Stenosis (%DS)</span>
                          <span className="font-mono text-slate-100">{draft.stenosisPct}%</span>
                        </div>
                        <input
                          type="range"
                          min={40}
                          max={100}
                          value={draft.stenosisPct}
                          onChange={(e) => setDraft((p) => ({ ...p, stenosisPct: Number(e.target.value) }))}
                          className="w-full h-1.5 accent-[#3882d6]"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between text-[10.5px]">
                          <span className="text-slate-400">Calcium Arc</span>
                          <span className="font-mono text-slate-100">{draft.calcificationArcDeg}°</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={360}
                          step={15}
                          value={draft.calcificationArcDeg}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, calcificationArcDeg: Number(e.target.value) }))
                          }
                          className="w-full h-1.5 accent-[#d99b26]"
                        />
                      </div>
                    </div>

                    <div className="flex-1 min-w-0 rounded-md bg-[#070a0f] border border-[#243041] flex flex-col overflow-hidden">
                      <div className="h-7 px-2.5 bg-[#0d121a] border-b border-[#243041] flex items-center justify-between text-[10.5px] font-mono">
                        <span className="text-slate-200 font-sans font-semibold">
                          Imported 3D Coronary Preview
                        </span>
                        <span className="text-[#8ee5be]">
                          {activeBuiltCase?.graph.orderedNodeIds.length ?? 0} nodes · Ready for 4D PCI
                        </span>
                      </div>
                      <div className="flex-1 min-h-0 relative">
                        {activeBuiltCase && (
                          <BeatingHeart3D
                            cardiacCase={activeBuiltCase}
                            calloutPins={activeBuiltCase.calloutPins}
                            lesionAnnotation={activeBuiltCase.lesionAnnotation}
                            showScctLabels
                            showCalloutPins
                            compact
                            className="w-full h-full"
                          />
                        )}
                      </div>
                    </div>
                  </>
                ) : importMode === 'cta' ? (
                  <>
                    <div className="flex-1 min-w-0 rounded-md bg-[#0b1017] border border-[#243041] p-2 flex flex-col gap-1.5 overflow-hidden">
                      {/* Dual Auto-Segmentation Engine Bar */}
                      <div className="flex items-center justify-between gap-2 shrink-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="hosp-zone-label shrink-0">A2 · Cardiac CT Auto-Seg</span>
                          {ctaCloudResult ? (
                            <span className="px-1.5 py-[1px] rounded border border-[#2d936c]/70 bg-[#0f2920] text-[#8ee5be] font-mono text-[9.5px] truncate">
                              AI {ctaCloudResult.stats.device} · {ctaCloudResult.stats.elapsedSec.toFixed(1)}s · Heart{' '}
                              {Math.round(ctaCloudResult.stats.heartVolumeMl)}mL · Aorta{' '}
                              {Math.round(ctaCloudResult.stats.aortaVolumeMl)}mL ·{' '}
                              {ctaCloudResult.stats.lcaNodes + ctaCloudResult.stats.rcaNodes} nodes
                            </span>
                          ) : ctaLocalStats ? (
                            <span className="px-1.5 py-[1px] rounded border border-[#324156] bg-[#111722] text-slate-300 font-mono text-[9.5px] truncate">
                              Local Seg · Heart {ctaLocalStats.heartVoxels} · Ao {ctaLocalStats.aortaVoxels} · Coro{' '}
                              {ctaLocalStats.coronaryVoxels} · Ca²⁺ {ctaLocalStats.calciumVoxels}
                            </span>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={ctaSegBusy !== 'idle'}
                            onClick={() => void handleRunCloudAutoSeg()}
                            title="Ephemeral de-identified inference on loztop Cloud Run (TotalSegmentator + nnU-Net, NVIDIA L4 GPU) · Zero retention"
                            className={`hosp-btn h-6 px-2 text-[10px] ${
                              ctaCloudResult ? 'hosp-btn-ok' : 'hosp-btn-active'
                            }`}
                          >
                            {ctaSegBusy === 'cloud' ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Cloud className="w-3 h-3" />
                            )}
                            <span>Cloud AI Auto-Segment</span>
                          </button>
                          <button
                            type="button"
                            disabled={!ctaVolume || ctaSegBusy !== 'idle'}
                            onClick={() => ctaVolume && applyLocalBrowserAutoSeg(ctaVolume, ctaTargetSys)}
                            title="Run fast (<150 ms) 100% browser-local multi-class cardiac CT auto-segmentation (zero upload)"
                            className={`hosp-btn h-6 px-2 text-[10px] ${
                              !ctaCloudResult && ctaSegMask ? 'hosp-btn-ok' : ''
                            }`}
                          >
                            <Cpu className="w-3 h-3" />
                            <span>Local Auto-Segment</span>
                          </button>
                        </div>
                      </div>

                      {ctaSegBusy === 'cloud' && ctaSegStage && (
                        <div className="px-2.5 py-1 rounded bg-[#0e2638] border border-[#38bdf8]/60 text-[10.5px] font-mono text-[#bae6fd] flex items-center gap-2 shrink-0">
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span className="truncate">{ctaSegStage}</span>
                        </div>
                      )}

                      {ctaSegNotice && ctaSegBusy === 'idle' && (
                        <div className="px-2.5 py-1 rounded bg-[#261d0c] border border-[#d99b26]/60 text-[10.5px] text-[#fde68a] flex items-center justify-between gap-2 shrink-0">
                          <span className="truncate">{ctaSegNotice}</span>
                          {ctaVolume && (
                            <button
                              type="button"
                              onClick={() => applyLocalBrowserAutoSeg(ctaVolume, ctaTargetSys)}
                              className="hosp-btn h-5 px-2 text-[9.5px] shrink-0"
                            >
                              Run Local Offline
                            </button>
                          )}
                        </div>
                      )}

                      {/* Live 3-Plane Cardiac CT MPR + Voxel-Exact Segmentation Overlay */}
                      <div className="flex-1 min-h-0 rounded bg-[#06090e] border border-[#1f2937] overflow-hidden">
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
                          <div className="h-full flex flex-col items-center justify-center p-4 text-center gap-2 text-slate-400">
                            <Cloud className="w-6 h-6 text-[#38bdf8]" />
                            <div className="text-[11.5px] text-slate-200 font-semibold">
                              {importFileName} ready for Cloud AI Auto-Segmentation
                            </div>
                            <div className="text-[10.5px] max-w-md">
                              Click <strong>Cloud AI Auto-Segment</strong> above to run TotalSegmentator + coronary centerline extraction on loztop Cloud Run (de-identified, zero retention).
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Bottom Manual Refinement & Target System Strip */}
                      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400 shrink-0">
                        <span className="truncate">
                          {ctaCloudResult
                            ? `Verify AI segmentation overlay & 3D meshes, then click Save & Launch Rehearsal.`
                            : `Click MPR to refine centerline (${ctaWaypoints.length} pts · min 3) or switch target vessel:`}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          {ctaVolume && !ctaCloudResult && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setCtaWaypoints(autoSeedHighHuWaypoints(ctaVolume, ctaTargetSys))
                                }
                                className="hosp-btn h-5 px-1.5 text-[9.5px]"
                                title="Re-seed curved coronary waypoints from high-HU tubular voxels"
                              >
                                <Wand2 className="w-2.5 h-2.5" />
                                <span>Auto-Seed High-HU</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setCtaWaypoints([])}
                                className="hosp-btn h-5 px-1 text-[9.5px]"
                                title="Clear manual waypoints"
                              >
                                <RotateCcw className="w-2.5 h-2.5" />
                              </button>
                            </>
                          )}
                          <select
                            value={ctaTargetSys}
                            onChange={(e) => {
                              const nextSys = e.target.value as 'LCA' | 'RCA';
                              setCtaTargetSys(nextSys);
                              if (ctaVolume && !ctaCloudResult) {
                                applyLocalBrowserAutoSeg(ctaVolume, nextSys);
                              }
                            }}
                            className="h-5 px-1.5 rounded bg-[#111722] border border-[#2c384b] text-slate-100 text-[10px]"
                          >
                            <option value="LCA">LCA Target</option>
                            <option value="RCA">RCA Target</option>
                          </select>
                        </div>
                      </div>
                    </div>

                    <div className="w-[300px] shrink-0 rounded-md bg-[#070a0f] border border-[#243041] flex flex-col overflow-hidden">
                      <div className="h-7 px-2.5 bg-[#0d121a] border-b border-[#243041] flex items-center justify-between text-[10.5px]">
                        <span className="font-semibold text-slate-200">
                          {ctaCloudResult ? 'Cloud AI 3D Model' : 'Extracted 3D Model'}
                        </span>
                        <span className="font-mono text-[#8ee5be]">
                          {activeBuiltCase ? `${activeBuiltCase.initialLesion.referenceDiameterMm} mm RVD` : 'Need ≥ 3 pts'}
                        </span>
                      </div>
                      <div className="flex-1 min-h-0 relative">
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
                            className="w-full h-full"
                          />
                        ) : (
                          <div className="h-full flex items-center justify-center p-4 text-center text-[11px] text-slate-500">
                            Run Cloud AI or Local Auto-Segment, or click ≥ 3 points on MPR slices to extract the 3D coronary model.
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                ) : importMode === 'angio' && angioDataUrl ? (
                  <>
                    <div className="w-[380px] shrink-0 rounded-md bg-[#0b1017] border border-[#243041] p-2 flex flex-col gap-1.5 overflow-hidden">
                      <div className="flex items-center justify-between gap-1 shrink-0">
                        <span className="hosp-zone-label">A3 · 2D QCA Caliper &amp; Trace</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={applyQuickDemoAngioTrace}
                            className="hosp-btn hosp-btn-ok h-6 px-2 text-[10px]"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>Quick Demo Trace</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAngioCaliper([]);
                              setAngioVesselPts([]);
                              setAngioBranchPts([]);
                              setAngioTool('caliper');
                            }}
                            className="hosp-btn h-6 px-1.5 text-[10px]"
                            title="Reset trace"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-1 shrink-0">
                        {(
                          [
                            ['caliper', `1. Caliper (${angioCaliper.length}/2)`],
                            ['vessel', `2. Vessel (${angioVesselPts.length})`],
                            ['branch', `3. Branch (${angioBranchPts.length})`],
                          ] as const
                        ).map(([t, lbl]) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setAngioTool(t)}
                            className={`hosp-btn h-6 px-1 text-[10px] ${
                              angioTool === t ? 'hosp-btn-active' : ''
                            }`}
                          >
                            <Crosshair className="w-2.5 h-2.5" />
                            <span>{lbl}</span>
                          </button>
                        ))}
                      </div>

                      <canvas
                        ref={angioCanvasRef}
                        width={360}
                        height={250}
                        onClick={handleAngioCanvasClick}
                        className="w-full flex-1 min-h-0 rounded bg-black border border-[#243041] cursor-crosshair object-contain"
                      />

                      <div className="grid grid-cols-3 gap-1.5 text-[10px] shrink-0">
                        <select
                          value={angioViewId}
                          onChange={(e) => setAngioViewId(e.target.value)}
                          className="h-6 px-1.5 rounded bg-[#111722] border border-[#2c384b] text-slate-100"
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
                          className="h-6 px-1.5 rounded bg-[#111722] border border-[#2c384b] text-slate-100 font-mono"
                        >
                          <option value={5}>5F (1.67mm)</option>
                          <option value={6}>6F (2.00mm)</option>
                          <option value={7}>7F (2.33mm)</option>
                        </select>
                        <select
                          value={angioTargetSys}
                          onChange={(e) => setAngioTargetSys(e.target.value as 'LCA' | 'RCA')}
                          className="h-6 px-1.5 rounded bg-[#111722] border border-[#2c384b] text-slate-100"
                        >
                          <option value="LCA">LCA</option>
                          <option value="RCA">RCA</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex-1 min-w-0 rounded-md bg-[#070a0f] border border-[#243041] flex flex-col overflow-hidden">
                      <div className="h-7 px-2.5 bg-[#0d121a] border-b border-[#243041] flex items-center justify-between text-[10.5px] font-mono">
                        <span className="font-sans font-semibold text-slate-200">
                          3D Epicardial Unprojection
                        </span>
                        <span className="text-[#8ee5be]">
                          {angioTraceResult
                            ? `${angioTraceResult.mmPerPx} mm/px · L ${angioTraceResult.lesionLengthMm} mm`
                            : 'Place 2 caliper + ≥3 vessel pts'}
                        </span>
                      </div>
                      <div className="flex-1 min-h-0 relative">
                        {activeBuiltCase ? (
                          <BeatingHeart3D
                            cardiacCase={activeBuiltCase}
                            calloutPins={activeBuiltCase.calloutPins}
                            lesionAnnotation={activeBuiltCase.lesionAnnotation}
                            showScctLabels
                            showCalloutPins
                            compact
                            className="w-full h-full"
                          />
                        ) : (
                          <div className="h-full flex items-center justify-center p-4 text-center text-[11px] text-slate-500">
                            Click 2 points across the guide catheter for QCA calibration, then trace the coronary artery (or click Quick Demo Trace).
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                ) : importMode === 'package' && importedPackageCase ? (
                  <>
                    <div className="w-[330px] shrink-0 rounded-md bg-[#0b1017] border border-[#243041] p-3 space-y-2 text-[11.5px]">
                      <div className="flex items-center gap-1.5 text-[#8ee5be] font-semibold">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>CoroVIST Case Package Loaded</span>
                      </div>
                      <div className="text-slate-100 font-semibold">{importedPackageCase.title}</div>
                      <p className="text-[11px] text-slate-400 leading-snug">
                        {importedPackageCase.presentation}
                      </p>
                      <div className="pt-1 border-t border-[#243041] space-y-1 font-mono text-[10.5px] text-slate-300">
                        <div>Target: {importedPackageCase.lesionAnnotation?.scctLabel ?? importedPackageCase.targetVesselLabel}</div>
                        <div>Guide: {importedPackageCase.recommendedGuide} · {importedPackageCase.accessRoute}</div>
                        <div>Nodes: {importedPackageCase.graph.orderedNodeIds.length}</div>
                      </div>
                    </div>
                    <div className="flex-1 min-w-0 rounded-md bg-[#070a0f] border border-[#243041] overflow-hidden relative">
                      <BeatingHeart3D
                        cardiacCase={importedPackageCase}
                        calloutPins={importedPackageCase.calloutPins}
                        lesionAnnotation={importedPackageCase.lesionAnnotation}
                        showScctLabels
                        showCalloutPins
                        compact
                        className="w-full h-full"
                      />
                    </div>
                  </>
                ) : null}
              </div>
            </div>
          ) : (
            /* TAB 2: 60-SECOND CASE BUILDER (and Clone & Modify) */
            <div className="flex-1 min-h-0 flex gap-3 p-3 overflow-hidden">
              {/* Left Scrollable Configuration Form */}
              <div className="flex-1 min-w-0 overflow-y-auto pr-1 space-y-2.5 text-[11px]">
                {/* Step 1: Real Human Anatomy Template */}
                <div className="rounded-md bg-[#0b1017] border border-[#243041] p-2.5 space-y-1.5">
                  <div className="hosp-zone-label">1. Real Human Anatomy Template</div>
                  <div className="grid grid-cols-4 gap-1">
                    {ANATOMY_TEMPLATES.map((tpl) => {
                      const active = draft.templateId === tpl.id && !draft.customGraph;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          title={`${tpl.label} — ${tpl.description}`}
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
                          className={`hosp-btn h-7 px-1.5 text-[10.5px] truncate ${
                            active ? 'hosp-btn-active' : ''
                          }`}
                        >
                          {tpl.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Step 2: Patient Profile & Renal Contrast Budget */}
                <div className="rounded-md bg-[#0b1017] border border-[#243041] p-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="hosp-zone-label">2. Patient Profile &amp; Vitals</span>
                    <span className="font-mono text-[10px] text-[#8ee5be]">
                      eGFR {draft.egfrMlMin} → Max Contrast {maxContrastMl} mL
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">Case Code</span>
                      <input
                        type="text"
                        value={draft.caseCode}
                        onChange={(e) => setDraft((p) => ({ ...p, caseCode: e.target.value }))}
                        className="w-full h-7 px-2 rounded bg-[#111722] border border-[#2c384b] text-slate-100 font-mono text-[11px]"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">Age / Sex</span>
                      <div className="flex gap-1">
                        <input
                          type="number"
                          min={25}
                          max={95}
                          value={draft.patientAge}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, patientAge: Number(e.target.value) || 65 }))
                          }
                          className="w-12 h-7 px-1.5 rounded bg-[#111722] border border-[#2c384b] text-slate-100 font-mono text-[11px]"
                        />
                        <select
                          value={draft.patientSex}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, patientSex: e.target.value as 'M' | 'F' }))
                          }
                          className="flex-1 h-7 px-1 rounded bg-[#111722] border border-[#2c384b] text-slate-100 text-[11px]"
                        >
                          <option value="M">M</option>
                          <option value="F">F</option>
                        </select>
                      </div>
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">Access</span>
                      <select
                        value={draft.accessRoute}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            accessRoute: e.target.value as UpcomingCaseDraft['accessRoute'],
                          }))
                        }
                        className="w-full h-7 px-1.5 rounded bg-[#111722] border border-[#2c384b] text-slate-100 text-[10.5px]"
                      >
                        <option value="Right Radial (6F)">Right Radial 6F</option>
                        <option value="Right Femoral (6F)">Right Femoral 6F</option>
                      </select>
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">Guide Catheter</span>
                      <select
                        value={draft.recommendedGuide ?? '6F EBU 3.5'}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            recommendedGuide: e.target.value as CardiacCase['recommendedGuide'],
                          }))
                        }
                        className="w-full h-7 px-1.5 rounded bg-[#111722] border border-[#2c384b] text-slate-100 text-[10.5px]"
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
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">HR (bpm)</span>
                      <input
                        type="number"
                        min={45}
                        max={125}
                        value={draft.baselineHrBpm}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, baselineHrBpm: Number(e.target.value) || 72 }))
                        }
                        className="w-full h-7 px-2 rounded bg-[#111722] border border-[#2c384b] text-slate-100 font-mono text-[11px]"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">BP Sys / Dia</span>
                      <div className="flex gap-1">
                        <input
                          type="number"
                          min={85}
                          max={190}
                          value={draft.baselineBpSys}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, baselineBpSys: Number(e.target.value) || 126 }))
                          }
                          className="w-1/2 h-7 px-1 rounded bg-[#111722] border border-[#2c384b] text-slate-100 font-mono text-[10.5px]"
                        />
                        <input
                          type="number"
                          min={50}
                          max={110}
                          value={draft.baselineBpDia}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, baselineBpDia: Number(e.target.value) || 76 }))
                          }
                          className="w-1/2 h-7 px-1 rounded bg-[#111722] border border-[#2c384b] text-slate-100 font-mono text-[10.5px]"
                        />
                      </div>
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">LVEF (%)</span>
                      <input
                        type="number"
                        min={20}
                        max={70}
                        value={draft.lvefPct}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, lvefPct: Number(e.target.value) || 55 }))
                        }
                        className="w-full h-7 px-2 rounded bg-[#111722] border border-[#2c384b] text-slate-100 font-mono text-[11px]"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">eGFR (mL/min)</span>
                      <input
                        type="number"
                        min={15}
                        max={110}
                        value={draft.egfrMlMin}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, egfrMlMin: Number(e.target.value) || 55 }))
                        }
                        className="w-full h-7 px-2 rounded bg-[#111722] border border-[#2c384b] text-slate-100 font-mono text-[11px]"
                      />
                    </label>
                  </div>
                </div>

                {/* Step 3: Target SCCT Lesion & Complexity */}
                <div className="rounded-md bg-[#0b1017] border border-[#243041] p-2.5 space-y-2">
                  <div className="hosp-zone-label">3. Target Lesion &amp; Complexity</div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">SCCT Segment (1–18)</span>
                      <select
                        value={draft.scctSegment}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            scctSegment: Number(e.target.value) as ScctSegmentNumber,
                          }))
                        }
                        className="w-full h-7 px-2 rounded bg-[#111722] border border-[#2c384b] text-slate-100 text-[11px]"
                      >
                        {SCCT_SEGMENTS_LIST.map((s) => (
                          <option key={s.segment} value={s.segment}>
                            Seg {s.segment} · {s.abbr} ({s.name})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">Plaque Morphology</span>
                      <select
                        value={draft.morphology}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            morphology: e.target.value as CoronaryLesionState['morphology'],
                          }))
                        }
                        className="w-full h-7 px-2 rounded bg-[#111722] border border-[#2c384b] text-slate-100 text-[11px]"
                      >
                        <option value="calcific_nodule">Calcific Nodule / Ring</option>
                        <option value="thrombotic_soft">Acute Thrombotic (ACS)</option>
                        <option value="fibro_lipid">Fibro-Lipid Plaque</option>
                        <option value="borderline_fibrous">Borderline Fibrous (Physiology)</option>
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-3 gap-x-3 gap-y-1.5">
                    <div>
                      <div className="flex justify-between text-[10px]">
                        <span className="text-slate-400">Stenosis %DS</span>
                        <span className="font-mono text-slate-100">{draft.stenosisPct}%</span>
                      </div>
                      <input
                        type="range"
                        min={40}
                        max={100}
                        value={draft.stenosisPct}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, stenosisPct: Number(e.target.value) }))
                        }
                        className="w-full h-1.5 accent-[#3882d6]"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px]">
                        <span className="text-slate-400">Length</span>
                        <span className="font-mono text-slate-100">{draft.lengthMm} mm</span>
                      </div>
                      <input
                        type="range"
                        min={8}
                        max={36}
                        value={draft.lengthMm}
                        onChange={(e) => setDraft((p) => ({ ...p, lengthMm: Number(e.target.value) }))}
                        className="w-full h-1.5 accent-[#3882d6]"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px]">
                        <span className="text-slate-400">Ref Ø (RVD)</span>
                        <span className="font-mono text-slate-100">{draft.rvdMm.toFixed(1)} mm</span>
                      </div>
                      <input
                        type="range"
                        min={2.2}
                        max={4.5}
                        step={0.1}
                        value={draft.rvdMm}
                        onChange={(e) => setDraft((p) => ({ ...p, rvdMm: Number(e.target.value) }))}
                        className="w-full h-1.5 accent-[#3882d6]"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px]">
                        <span className="text-slate-400">Ca²⁺ Arc</span>
                        <span className="font-mono text-slate-100">{draft.calcificationArcDeg}°</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={360}
                        step={15}
                        value={draft.calcificationArcDeg}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, calcificationArcDeg: Number(e.target.value) }))
                        }
                        className="w-full h-1.5 accent-[#d99b26]"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px]">
                        <span className="text-slate-400">Ca²⁺ Thick</span>
                        <span className="font-mono text-slate-100">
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
                        className="w-full h-1.5 accent-[#d99b26]"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px]">
                        <span className="text-slate-400">Thrombus</span>
                        <span className="font-mono text-slate-100">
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
                        className="w-full h-1.5 accent-[#ef4444]"
                      />
                    </div>
                  </div>

                  {/* Bifurcation & CTO toggles */}
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.isBifurcation)}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, isBifurcation: e.target.checked }))
                        }
                        className="accent-[#3882d6]"
                      />
                      <span>Bifurcation</span>
                    </label>
                    {draft.isBifurcation && (
                      <select
                        value={draft.medinaClass ?? '1,1,0'}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, medinaClass: e.target.value as MedinaClass }))
                        }
                        className="h-6 px-1.5 rounded bg-[#111722] border border-[#2c384b] text-slate-100 font-mono text-[10.5px]"
                      >
                        {(['1,1,1', '1,1,0', '1,0,1', '0,1,1', '0,1,0', '0,0,1'] as MedinaClass[]).map(
                          (m) => (
                            <option key={m} value={m}>
                              Medina {m}
                            </option>
                          )
                        )}
                      </select>
                    )}

                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer">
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
                        className="accent-[#ef4444]"
                      />
                      <span>CTO (100%)</span>
                    </label>
                    {draft.isCto && (
                      <label className="inline-flex items-center gap-1.5 text-[10.5px] text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(draft.ctoBluntStump)}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, ctoBluntStump: e.target.checked }))
                          }
                          className="accent-[#d99b26]"
                        />
                        <span>Blunt Stump</span>
                      </label>
                    )}
                  </div>
                </div>

                {/* Step 4: Schedule & Attending Notes */}
                <div className="rounded-md bg-[#0b1017] border border-[#243041] p-2.5 grid grid-cols-[1fr_1.6fr] gap-2">
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-slate-400">Schedule Slot</span>
                    <input
                      type="text"
                      value={draft.scheduledAtLabel ?? ''}
                      onChange={(e) => setDraft((p) => ({ ...p, scheduledAtLabel: e.target.value }))}
                      placeholder="Tomorrow 08:30 · Lab 2"
                      className="w-full h-7 px-2 rounded bg-[#111722] border border-[#2c384b] text-slate-100 text-[11px]"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-slate-400">Attending Strategy Notes</span>
                    <input
                      type="text"
                      value={draft.operatorNotes ?? ''}
                      onChange={(e) => setDraft((p) => ({ ...p, operatorNotes: e.target.value }))}
                      placeholder="Key procedural strategy & hazards..."
                      className="w-full h-7 px-2 rounded bg-[#111722] border border-[#2c384b] text-slate-100 text-[11px]"
                    />
                  </label>
                </div>
              </div>

              {/* Right Live 3D Preview & Auto-Computed Scores Column */}
              <div className="w-[370px] shrink-0 flex flex-col gap-2 min-h-0">
                <div className="flex-1 min-h-0 rounded-md bg-[#070a0f] border border-[#243041] flex flex-col overflow-hidden">
                  <div className="h-7 px-2.5 bg-[#0d121a] border-b border-[#243041] flex items-center justify-between text-[11px] shrink-0">
                    <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                      <HeartPulse className="w-3.5 h-3.5 text-[#5299d3]" />
                      Live 3D Preview
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">
                      {ann?.scctLabel ?? 'Seg 7 mLAD'}
                    </span>
                  </div>
                  <div className="flex-1 min-h-0 relative">
                    {activeBuiltCase && (
                      <BeatingHeart3D
                        cardiacCase={activeBuiltCase}
                        calloutPins={activeBuiltCase.calloutPins}
                        lesionAnnotation={activeBuiltCase.lesionAnnotation}
                        showScctLabels
                        showCalloutPins
                        compact
                        className="w-full h-full"
                      />
                    )}
                  </div>
                </div>

                {/* Auto-Derived Clinical Complexity & Physiology Readout */}
                <div className="rounded-md bg-[#0b1017] border border-[#243041] p-2.5 space-y-1.5 font-mono tabular-nums text-[10.5px] shrink-0">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">SYNTAX I Score</span>
                    <span className="font-bold text-slate-100">
                      {ann ? `${ann.syntax.totalScore} · ${ann.syntax.tier}` : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Fujino Ca²⁺ / ACC-AHA</span>
                    <span className="font-semibold text-[#f5ce7a]">
                      {ann ? `${ann.fujinoCalciumScore}/4 · Type ${ann.accAhaClass}` : '—'}
                    </span>
                  </div>
                  {ann?.jCto && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">J-CTO Difficulty</span>
                      <span className="font-semibold text-[#fca5a5]">
                        {ann.jCto.totalScore}/5 ({ann.jCto.difficulty})
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Est. Baseline iFR / FFR</span>
                    <span className="text-[#93c5fd] font-semibold">
                      {ann?.baselineExpectedIfr?.toFixed(2)} / {ann?.baselineExpectedFfr?.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Optimal Working View</span>
                    <span className="text-slate-200">
                      {activeBuiltCase?.defaultView.viewName ?? 'RAO Cran'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Recommended Device</span>
                    <span className="text-[#8ee5be] font-semibold">
                      {activeBuiltCase?.recommendedStentLabel ?? '—'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Shared Modal Footer */}
        <div className="px-4 py-2 border-t border-[#243041] bg-[#0d121a] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            disabled={!activeBuiltCase}
            onClick={handleDownloadJson}
            className="hosp-btn h-8 px-3 text-[11.5px]"
          >
            <Download className="w-3.5 h-3.5 text-slate-400" />
            <span>Export .corovist.json</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!activeBuiltCase}
              onClick={() => activeBuiltCase && onSaveCase(activeBuiltCase, false)}
              className="hosp-btn h-8 px-3 text-[11.5px]"
            >
              <Save className="w-3.5 h-3.5 text-[#93c5fd]" />
              <span>Save to Upcoming List</span>
            </button>
            <button
              type="button"
              disabled={!activeBuiltCase}
              onClick={() => activeBuiltCase && onSaveCase(activeBuiltCase, true)}
              className="hosp-btn hosp-btn-primary h-8 px-4 text-[12px] font-semibold"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Save &amp; Launch Rehearsal</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
