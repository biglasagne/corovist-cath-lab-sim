// ============================================================================
// CoroVIST — Exact DICOM LPS Cardiac C-Arm Perspective Geometry
//   +X = Patient Left (viewer right at AP 0°)
//   +Y = Patient Posterior (Thoracic Spine — shifts RIGHT in LAO, LEFT in RAO)
//   +Z = Patient Superior (Head — Hemidiaphragm rises UP in CRAN, drops in CAUD)
//   Origin (0, 0, 0) = Aortic Annulus; Cardiac Isocenter ≈ (+10, -12, -24) mm
// ============================================================================

import { CardiacCArmAngles, Vec3 } from '../types/coronary';

export interface CardiacProjectionCamera {
  /** Under-table X-ray focal spot in DICOM LPS (mm) */
  sourcePos: Vec3;
  /** C-arm rotational isocenter in DICOM LPS (mm) */
  isoCenter: Vec3;
  /** Unit ray direction from source toward anterior flat-panel detector */
  beamDir: Vec3;
  /** Screen-right horizontal unit axis in LPS */
  axisU: Vec3;
  /** Screen-up vertical unit axis in LPS */
  axisV: Vec3;
  /** Source-to-Object Distance (mm) */
  sodMm: number;
  /** Source-to-Image-Detector Distance (mm) */
  sidMm: number;
  /** Pixels per mm at isocenter plane */
  pxPerMmAtIso: number;
  /** Viewport dimensions (CSS px) */
  width: number;
  height: number;
  /** Copy of active C-arm angles */
  angles: CardiacCArmAngles;
}

export interface CardiacProjectedPoint {
  x: number;
  y: number;
  depthMm: number;
  scalePxPerMm: number;
  visible: boolean;
}

export interface CardiacOrientationLabels {
  left: string;
  right: string;
  top: string;
  bottom: string;
  angleTag: string;
  shortViewName: string;
}

/** Cardiac isocenter centered over LV/epicardial coronary tree (LPS mm) */
export const CARDIAC_ISOCENTER_LPS: Readonly<Vec3> = {
  x: 10,
  y: -12,
  z: -24,
};

const DEG2RAD = Math.PI / 180;
export const CARDIAC_SOD_MM = 750;
export const CARDIAC_SID_MM = 1150;

/**
 * Create a true perspective DICOM LPS cardiac C-arm camera.
 *
 * Verified clinical projection invariants:
 * - AP (0°, 0°): +X (Left) -> screen right, +Z (Superior) -> screen up, Spine (+Y) centered.
 * - LAO (+45°, 0°): Thoracic spine (+Y) projects RIGHT of center; RCA unwraps to LEFT of spine.
 * - RAO (-30°, 0°): Thoracic spine (+Y) projects LEFT of center.
 * - CRAN (+25°): Posterior/inferior hemidiaphragm dome rises UP into lower FOV.
 * - CAUD (-30°): Hemidiaphragm dome drops DOWN out of inferior FOV; Spider (+45°, -30°)
 *   splits LMCA -> LAD (up-left) and LCx (down-right).
 */
export function createCardiacCamera(
  angles: CardiacCArmAngles,
  width: number,
  height: number
): CardiacProjectionCamera {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const theta = angles.laoRaoDeg * DEG2RAD; // + = LAO, - = RAO
  const phi = angles.cranCaudDeg * DEG2RAD; // + = CRAN, - = CAUD

  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const cosP = Math.cos(phi);
  const sinP = Math.sin(phi);

  // Horizontal screen-right axis u = (cos θ, sin θ, 0)
  // For posterior spine (0, +Y, 0): dot(spine, u) = +Y * sin θ -> RIGHT in LAO (+), LEFT in RAO (-)
  const axisU: Vec3 = {
    x: cosT,
    y: sinT,
    z: 0,
  };

  // Beam direction from under-table X-ray tube to flat-panel detector:
  // At AP (0, 0): (0, -1, 0) (Posterior -> Anterior).
  // LAO rotates detector toward Patient Left (+X); CRAN tilts detector toward Superior (+Z).
  const beamDir: Vec3 = {
    x: sinT * cosP,
    y: -cosT * cosP,
    z: sinP,
  };

  // Screen-up axis v = beamDir × axisU (right-handed: u × v = beamDir)
  // At AP (0, 0): (0, 0, +1). At CRAN (+φ): (-sin θ sin φ, +cos θ sin φ, cos φ).
  const axisV: Vec3 = {
    x: beamDir.y * axisU.z - beamDir.z * axisU.y,
    y: beamDir.z * axisU.x - beamDir.x * axisU.z,
    z: beamDir.x * axisU.y - beamDir.y * axisU.x,
  };

  // Apply table panning along screen axes u/v (mm)
  const panX = Number.isFinite(angles.panX) ? angles.panX : 0;
  const panY = Number.isFinite(angles.panY) ? angles.panY : 0;
  const isoCenter: Vec3 = {
    x: CARDIAC_ISOCENTER_LPS.x - axisU.x * panX - axisV.x * panY,
    y: CARDIAC_ISOCENTER_LPS.y - axisU.y * panX - axisV.y * panY,
    z: CARDIAC_ISOCENTER_LPS.z - axisU.z * panX - axisV.z * panY,
  };

  const sourcePos: Vec3 = {
    x: isoCenter.x - beamDir.x * CARDIAC_SOD_MM,
    y: isoCenter.y - beamDir.y * CARDIAC_SOD_MM,
    z: isoCenter.z - beamDir.z * CARDIAC_SOD_MM,
  };

  // Detector FOV in mm spans min(width, height) cleanly (with cardiac magnification factor)
  const fovMm = Math.max(80, Math.min(320, (angles.fovCm || 20) * 10));
  const minDim = Math.min(safeW, safeH);
  const pxPerMmAtIso = minDim / fovMm;

  return {
    sourcePos,
    isoCenter,
    beamDir,
    axisU,
    axisV,
    sodMm: CARDIAC_SOD_MM,
    sidMm: CARDIAC_SID_MM,
    pxPerMmAtIso,
    width: safeW,
    height: safeH,
    angles,
  };
}

/**
 * Perspective projection of a 3D DICOM LPS point (mm) onto 2D cardiac monitor CSS pixels.
 */
export function projectCardiac3DTo2D(
  pos: Vec3,
  cam: CardiacProjectionCamera
): CardiacProjectedPoint {
  const rx = pos.x - cam.sourcePos.x;
  const ry = pos.y - cam.sourcePos.y;
  const rz = pos.z - cam.sourcePos.z;

  const depthMm = rx * cam.beamDir.x + ry * cam.beamDir.y + rz * cam.beamDir.z;
  if (depthMm <= 40) {
    return { x: -9999, y: -9999, depthMm, scalePxPerMm: 0, visible: false };
  }

  const uMm = rx * cam.axisU.x + ry * cam.axisU.y + rz * cam.axisU.z;
  const vMm = rx * cam.axisV.x + ry * cam.axisV.y + rz * cam.axisV.z;

  const persp = cam.sodMm / depthMm;
  const scalePxPerMm = cam.pxPerMmAtIso * persp;
  const x = cam.width * 0.5 + uMm * scalePxPerMm;
  const y = cam.height * 0.5 - vMm * scalePxPerMm;

  const margin = 120;
  const visible =
    x >= -margin && x <= cam.width + margin && y >= -margin && y <= cam.height + margin;

  return { x, y, depthMm, scalePxPerMm, visible };
}

/**
 * Classify standard cardiology working view name & anatomical edge labels from C-arm angles.
 */
export function getCardiacOrientationLabels(
  angles: CardiacCArmAngles
): CardiacOrientationLabels {
  const lr = Math.round(angles.laoRaoDeg);
  const cc = Math.round(angles.cranCaudDeg);

  const lrStr = Math.abs(lr) < 3 ? 'AP 0°' : lr > 0 ? `LAO ${lr}°` : `RAO ${Math.abs(lr)}°`;
  const ccStr = Math.abs(cc) < 3 ? '0°' : cc > 0 ? `CRAN ${cc}°` : `CAUD ${Math.abs(cc)}°`;
  const angleTag = Math.abs(cc) < 3 ? lrStr : `${lrStr}  ${ccStr}`;

  let shortViewName = angles.viewName ?? '';
  if (!shortViewName) {
    if (lr >= 30 && cc <= -18) shortViewName = 'SPIDER (LAO CAUD)';
    else if (lr <= -18 && cc >= 15) shortViewName = 'RAO CRANIAL';
    else if (lr >= 25 && cc >= 15) shortViewName = 'LAO CRANIAL';
    else if (lr <= -18 && cc <= -12) shortViewName = 'RAO CAUDAL';
    else if (lr >= 30 && Math.abs(cc) < 12) shortViewName = 'LAO STRAIGHT (RCA)';
    else if (Math.abs(lr) < 12 && cc >= 20) shortViewName = 'AP CRANIAL';
    else if (Math.abs(lr) < 12 && cc <= -15) shortViewName = 'AP CAUDAL';
    else shortViewName = 'CUSTOM OBLIQUE';
  }

  // Screen edge anatomical orientation markers
  const left = lr > 20 ? 'A/R' : lr < -20 ? 'P/R' : 'R';
  const right = lr > 20 ? 'P/L' : lr < -20 ? 'A/L' : 'L';
  const top = cc > 18 ? 'H/A' : cc < -18 ? 'H/P' : 'H';
  const bottom = cc > 18 ? 'F/P' : cc < -18 ? 'F/A' : 'F';

  return { left, right, top, bottom, angleTag, shortViewName };
}
