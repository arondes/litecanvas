import type {
  ExifMetadata,
  FourPointQuad,
  GeometryConfig,
  GeometryLineSegment,
  HorizonDetectionResult,
  RetouchStroke,
  VerticalDetectionResult,
} from '../types/editor';

export function createDefaultFourPointQuad(): FourPointQuad {
  return {
    tl: { x: 0, y: 0 },
    tr: { x: 1, y: 0 },
    br: { x: 1, y: 1 },
    bl: { x: 0, y: 1 },
  };
}

export const DEFAULT_GEOMETRY: GeometryConfig = {
  straighten: 0,
  vertical: 0,
  horizontal: 0,
  distortion: 0,
  vignette: 0,
  chromaticAberration: 0,
  autoLensProfile: false,
  autoCropCompensate: true,
  fourPoint: createDefaultFourPointQuad(),
};

export function cloneGeometry(g?: GeometryConfig): GeometryConfig {
  const quad = g?.fourPoint;
  return {
    ...DEFAULT_GEOMETRY,
    ...g,
    autoCropCompensate: g?.autoCropCompensate ?? true,
    fourPoint: quad
      ? {
          tl: { ...quad.tl },
          tr: { ...quad.tr },
          br: { ...quad.br },
          bl: { ...quad.bl },
        }
      : createDefaultFourPointQuad(),
  };
}

function clampVal(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function clampU8(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = clampVal((x - edge0) / (edge1 - edge0 || 1e-5), 0, 1);
  return t * t * (3 - 2 * t);
}

export function isFourPointIdentity(q?: FourPointQuad): boolean {
  if (!q) return true;
  return (
    Math.abs(q.tl.x) < 0.002 &&
    Math.abs(q.tl.y) < 0.002 &&
    Math.abs(q.tr.x - 1) < 0.002 &&
    Math.abs(q.tr.y) < 0.002 &&
    Math.abs(q.br.x - 1) < 0.002 &&
    Math.abs(q.br.y - 1) < 0.002 &&
    Math.abs(q.bl.x) < 0.002 &&
    Math.abs(q.bl.y - 1) < 0.002
  );
}

export function isGeometryNeutral(g?: GeometryConfig): boolean {
  if (!g) return true;
  return (
    Math.abs(g.straighten) < 0.01 &&
    Math.abs(g.vertical) < 0.01 &&
    Math.abs(g.horizontal) < 0.01 &&
    Math.abs(g.distortion) < 0.01 &&
    Math.abs(g.vignette) < 0.01 &&
    Math.abs(g.chromaticAberration) < 0.01 &&
    isFourPointIdentity(g.fourPoint)
  );
}

/**
 * Lens Profile lookup (P2): estimates distortion, vignette, and CA defaults from EXIF lens/focal info.
 */
export function recommendLensProfile(
  exif?: ExifMetadata
): Pick<GeometryConfig, 'distortion' | 'vignette' | 'chromaticAberration'> {
  const lens = (exif?.lensModel || '').toLowerCase();
  const focalMatch = (exif?.focalLength || '').match(/(\d+(?:\.\d+)?)/);
  const focalMm = focalMatch ? parseFloat(focalMatch[1]) : 35;

  if (lens.includes('24-70') || focalMm <= 28) {
    return { distortion: 12, vignette: 24, chromaticAberration: 28 };
  }
  if (lens.includes('50mm') || focalMm >= 45) {
    return { distortion: 4, vignette: 18, chromaticAberration: 22 };
  }
  if (lens.includes('35mm') || (focalMm > 28 && focalMm < 45)) {
    return { distortion: 8, vignette: 20, chromaticAberration: 24 };
  }
  return { distortion: 6, vignette: 18, chromaticAberration: 20 };
}

/**
 * Detailed non-AI Horizon Line Analysis using Sobel near-horizontal edge extraction
 * + Radon-Hough projection concentration voting (-15..+15 deg).
 * Returns straighten angle, confidence score (0..1), and normalized horizon line endpoints
 * so the user can visually inspect and manually override any misdetection.
 */
export function analyzeHorizonLine(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): HorizonDetectionResult {
  if (width < 12 || height < 12) {
    return { angleDeg: 0, confidence: 0, edgeCount: 0, lineNorm: null };
  }

  const scale = Math.min(1, 160 / Math.max(width, height));
  const dw = Math.max(12, Math.round(width * scale));
  const dh = Math.max(12, Math.round(height * scale));

  const luma = new Float32Array(dw * dh);
  const alphaMask = new Uint8Array(dw * dh);

  for (let dy = 0; dy < dh; dy++) {
    const sy = Math.min(height - 1, Math.floor((dy / dh) * height));
    for (let dx = 0; dx < dw; dx++) {
      const sx = Math.min(width - 1, Math.floor((dx / dw) * width));
      const si = (sy * width + sx) * 4;
      const di = dy * dw + dx;
      luma[di] = 0.2126 * rgba[si] + 0.7152 * rgba[si + 1] + 0.0722 * rgba[si + 2];
      alphaMask[di] = rgba[si + 3] >= 128 ? 1 : 0;
    }
  }

  const cx = dw * 0.5;
  const cy = dh * 0.5;
  const edgeX: number[] = [];
  const edgeY: number[] = [];
  const edgeW: number[] = [];
  let totalEdgeW = 0;

  for (let y = 1; y < dh - 1; y++) {
    for (let x = 1; x < dw - 1; x++) {
      const idx = y * dw + x;
      if (!alphaMask[idx]) continue;
      const gx = luma[idx + 1] - luma[idx - 1];
      const gy = luma[idx + dw] - luma[idx - dw];
      const absGy = Math.abs(gy);
      if (absGy >= 14 && absGy > Math.abs(gx) * 1.35) {
        edgeX.push(x - cx);
        edgeY.push(y - cy);
        edgeW.push(absGy);
        totalEdgeW += absGy;
      }
    }
  }

  if (edgeX.length < 6 || totalEdgeW <= 0) {
    return {
      angleDeg: 0,
      confidence: 0,
      edgeCount: edgeX.length,
      lineNorm: { x1: 0.12, y1: 0.5, x2: 0.88, y2: 0.5 },
    };
  }

  const diag = Math.ceil(Math.hypot(dw, dh)) + 4;
  const projLen = diag * 2 + 1;
  const proj = new Float64Array(projLen);

  let bestAngle = 0;
  let bestScore = -1;
  let bestPeakIdx = diag;
  let bestBandSum = 0;
  let sumScores = 0;
  let angleSteps = 0;

  for (let stepIdx = -30; stepIdx <= 30; stepIdx++) {
    const angleDeg = stepIdx * 0.5;
    const rad = (angleDeg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);

    proj.fill(0);
    for (let i = 0; i < edgeX.length; i++) {
      const s = Math.round(edgeY[i] * cosA + edgeX[i] * sinA) + diag;
      if (s >= 0 && s < projLen) {
        proj[s] += edgeW[i];
      }
    }

    let score = 0;
    let peakIdx = diag;
    let peakVal = -1;
    for (let s = 0; s < projLen; s++) {
      const v = proj[s];
      if (v > 0) {
        score += v * v;
        if (v > peakVal) {
          peakVal = v;
          peakIdx = s;
        }
      }
    }

    score *= 1 - Math.abs(angleDeg) * 0.0005;
    sumScores += score;
    angleSteps++;

    if (score > bestScore) {
      bestScore = score;
      bestAngle = angleDeg;
      bestPeakIdx = peakIdx;
      let band = 0;
      for (let k = Math.max(0, peakIdx - 2); k <= Math.min(projLen - 1, peakIdx + 2); k++) {
        band += proj[k];
      }
      bestBandSum = band;
    }
  }

  const meanScore = sumScores / Math.max(1, angleSteps);
  const sharpnessRatio = meanScore > 0 ? clampVal((bestScore / meanScore - 1) / 3.2, 0, 1) : 0;
  const lineRatio = clampVal(bestBandSum / totalEdgeW, 0, 1);
  const confidence = clampVal(0.6 * lineRatio + 0.4 * sharpnessRatio, 0, 1);

  const rounded = Math.round(bestAngle * 2) / 2;
  const angleDeg = Math.abs(rounded) < 0.4 ? 0 : clampVal(rounded, -15, 15);

  // Reconstruct normalized horizon guide line from (bestAngle, bestPeakIdx - diag)
  // s = (y - cy)*cos(a) + (x - cx)*sin(a)
  const rad = (bestAngle * Math.PI) / 180;
  const cosA = Math.cos(rad) || 1e-4;
  const sinA = Math.sin(rad);
  const sOffset = bestPeakIdx - diag;
  const xStart = dw * 0.12;
  const xEnd = dw * 0.88;
  const yStart = cy + (sOffset - (xStart - cx) * sinA) / cosA;
  const yEnd = cy + (sOffset - (xEnd - cx) * sinA) / cosA;

  const lineNorm: GeometryLineSegment = {
    x1: Number((xStart / dw).toFixed(4)),
    y1: Number(clampVal(yStart / dh, 0.06, 0.94).toFixed(4)),
    x2: Number((xEnd / dw).toFixed(4)),
    y2: Number(clampVal(yEnd / dh, 0.06, 0.94).toFixed(4)),
  };

  return {
    angleDeg,
    confidence,
    edgeCount: edgeX.length,
    lineNorm,
  };
}

/**
 * Backward-compatible scalar horizon tilt angle detector (-15..+15 deg).
 */
export function autoDetectHorizonAngle(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): number {
  return analyzeHorizonLine(rgba, width, height).angleDeg;
}

/**
 * Computes straighten angle (-45..+45 deg) from a user-drawn reference line segment.
 * Automatically snaps to horizontal if |dx| >= |dy| or vertical if |dy| > |dx|.
 */
export function computeStraightenFromLine(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  imageAspect = 1
): number {
  const aspect = imageAspect > 0.05 ? imageAspect : 1;
  const dx = (p2.x - p1.x) * aspect;
  const dy = p2.y - p1.y;
  if (Math.hypot(dx, dy) < 0.005) return 0;

  let angleDeg: number;
  if (Math.abs(dx) >= Math.abs(dy)) {
    // Horizontal reference line: ensure left-to-right direction
    const nx = dx >= 0 ? dx : -dx;
    const ny = dx >= 0 ? dy : -dy;
    angleDeg = (-Math.atan2(ny, nx) * 180) / Math.PI;
  } else {
    // Vertical reference line: ensure top-to-bottom direction
    const nx = dy >= 0 ? dx : -dx;
    const ny = dy >= 0 ? dy : -dy;
    angleDeg = (Math.atan2(nx, ny) * 180) / Math.PI;
  }

  const rounded = Math.round(angleDeg * 10) / 10;
  return clampVal(Math.abs(rounded) < 0.05 ? 0 : rounded, -45, 45);
}

/**
 * Computes vertical keystone perspective (-100..+100) and optional straighten roll (-45..+45)
 * from two building vertical guide lines in normalized 0..1 coordinates.
 */
export function computeVerticalPerspectiveFromGuides(
  guideA: GeometryLineSegment,
  guideB: GeometryLineSegment,
  imageAspect = 1
): { vertical: number; straighten: number } {
  const normGuide = (g: GeometryLineSegment) => {
    const topFirst = g.y1 <= g.y2;
    const tx = topFirst ? g.x1 : g.x2;
    const ty = topFirst ? g.y1 : g.y2;
    const bx = topFirst ? g.x2 : g.x1;
    const by = topFirst ? g.y2 : g.y1;
    const dy = Math.max(0.05, by - ty);
    const midX = (tx + bx) * 0.5;
    // Slope dx_centered / dy_centered in [-1, 1] normalized space
    const slope = (bx - tx) / dy;
    return { midX, slope };
  };

  const a = normGuide(guideA);
  const b = normGuide(guideB);
  const left = a.midX <= b.midX ? a : b;
  const right = a.midX <= b.midX ? b : a;

  const midSepNorm = Math.max(0.15, (right.midX - left.midX) * 2); // in [-1, 1] width units
  const convergence = right.slope - left.slope; // >0 means narrower at top (/ \)
  const avgSlope = (left.slope + right.slope) * 0.5;

  const vKey = -convergence / midSepNorm;
  const vertical = clampVal(Math.round((vKey / 0.34) * 100), -100, 100);

  const aspect = imageAspect > 0.05 ? imageAspect : 1;
  const straighten = clampVal(
    Math.round(((Math.atan(avgSlope * aspect) * 180) / Math.PI) * 10) / 10,
    -45,
    45
  );

  return { vertical, straighten };
}

/**
 * Non-AI Architectural Vertical Line Analyzer:
 * Detects dominant near-vertical edges in left and right image halves via Sobel + Radon-Hough
 * voting, estimating vertical keystone convergence and initial left/right visual guide lines.
 */
export function analyzeBuildingVerticals(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): VerticalDetectionResult {
  const defaultGuides: VerticalDetectionResult = {
    vertical: 0,
    straighten: 0,
    confidence: 0,
    leftGuide: { x1: 0.25, y1: 0.15, x2: 0.25, y2: 0.85 },
    rightGuide: { x1: 0.75, y1: 0.15, x2: 0.75, y2: 0.85 },
  };
  if (width < 16 || height < 16) return defaultGuides;

  const scale = Math.min(1, 160 / Math.max(width, height));
  const dw = Math.max(16, Math.round(width * scale));
  const dh = Math.max(16, Math.round(height * scale));
  const luma = new Float32Array(dw * dh);

  for (let dy = 0; dy < dh; dy++) {
    const sy = Math.min(height - 1, Math.floor((dy / dh) * height));
    for (let dx = 0; dx < dw; dx++) {
      const sx = Math.min(width - 1, Math.floor((dx / dw) * width));
      const si = (sy * width + sx) * 4;
      luma[dy * dw + dx] = 0.2126 * rgba[si] + 0.7152 * rgba[si + 1] + 0.0722 * rgba[si + 2];
    }
  }

  const voteHalf = (xMin: number, xMax: number, fallbackNormX: number) => {
    const ex: number[] = [];
    const ey: number[] = [];
    const ew: number[] = [];
    const cx = dw * 0.5;
    const cy = dh * 0.5;
    let totalW = 0;

    for (let y = 1; y < dh - 1; y++) {
      for (let x = Math.max(1, xMin); x < Math.min(dw - 1, xMax); x++) {
        const idx = y * dw + x;
        const gx = luma[idx + 1] - luma[idx - 1];
        const gy = luma[idx + dw] - luma[idx - dw];
        const absGx = Math.abs(gx);
        if (absGx >= 16 && absGx > Math.abs(gy) * 1.35) {
          ex.push(x - cx);
          ey.push(y - cy);
          ew.push(absGx);
          totalW += absGx;
        }
      }
    }

    if (ex.length < 6 || totalW <= 0) {
      return {
        slopeDeg: 0,
        confidence: 0,
        guide: { x1: fallbackNormX, y1: 0.15, x2: fallbackNormX, y2: 0.85 },
      };
    }

    const diag = Math.ceil(Math.hypot(dw, dh)) + 4;
    const projLen = diag * 2 + 1;
    const proj = new Float64Array(projLen);
    let bestAngle = 0;
    let bestScore = -1;
    let bestPeak = diag;
    let bestBand = 0;

    // Angle of vertical line tilted by theta (x - cx = (y - cy) * tan(theta))
    for (let step = -32; step <= 32; step++) {
      const deg = step * 0.5; // -16..+16 deg
      const rad = (deg * Math.PI) / 180;
      const cosA = Math.cos(rad);
      const sinA = Math.sin(rad);
      proj.fill(0);

      for (let i = 0; i < ex.length; i++) {
        const s = Math.round(ex[i] * cosA - ey[i] * sinA) + diag;
        if (s >= 0 && s < projLen) proj[s] += ew[i];
      }

      let score = 0;
      let peakIdx = diag;
      let peakVal = -1;
      for (let s = 0; s < projLen; s++) {
        const v = proj[s];
        if (v > 0) {
          score += v * v;
          if (v > peakVal) {
            peakVal = v;
            peakIdx = s;
          }
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestAngle = deg;
        bestPeak = peakIdx;
        let band = 0;
        for (let k = Math.max(0, peakIdx - 2); k <= Math.min(projLen - 1, peakIdx + 2); k++) {
          band += proj[k];
        }
        bestBand = band;
      }
    }

    const rad = (bestAngle * Math.PI) / 180;
    const cosA = Math.cos(rad) || 1e-4;
    const sinA = Math.sin(rad);
    const sOffset = bestPeak - diag;
    const yTop = dh * 0.14;
    const yBot = dh * 0.86;
    const xTop = cx + (sOffset + (yTop - cy) * sinA) / cosA;
    const xBot = cx + (sOffset + (yBot - cy) * sinA) / cosA;

    const conf = clampVal(bestBand / totalW, 0, 1);
    return {
      slopeDeg: bestAngle,
      confidence: conf,
      guide: {
        x1: Number(clampVal(xTop / dw, 0.05, 0.95).toFixed(4)),
        y1: 0.14,
        x2: Number(clampVal(xBot / dw, 0.05, 0.95).toFixed(4)),
        y2: 0.86,
      },
    };
  };

  const left = voteHalf(1, Math.floor(dw * 0.48), 0.25);
  const right = voteHalf(Math.ceil(dw * 0.52), dw - 1, 0.75);
  const confidence = Number(Math.min(left.confidence, right.confidence).toFixed(2));
  const solved = computeVerticalPerspectiveFromGuides(
    left.guide,
    right.guide,
    width / Math.max(1, height)
  );

  return {
    vertical: solved.vertical,
    straighten: solved.straighten,
    confidence,
    leftGuide: left.guide,
    rightGuide: right.guide,
  };
}

/**
 * Solves 3x3 homography mapping output unit square [(0,0),(1,0),(1,1),(0,1)]
 * to normalized source quad [tl, tr, br, bl]. Returns row-major 9 floats or null if singular.
 */
export function solveQuadHomography(
  quad: FourPointQuad
): [number, number, number, number, number, number, number, number, number] | null {
  const srcPts = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
  const dstPts = [quad.tl, quad.tr, quad.br, quad.bl];

  // Build 8x9 augmented matrix for Gaussian elimination
  const M: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const x = srcPts[i].x;
    const y = srcPts[i].y;
    const X = dstPts[i].x;
    const Y = dstPts[i].y;
    M.push([x, y, 1, 0, 0, 0, -X * x, -X * y, X]);
    M.push([0, 0, 0, x, y, 1, -Y * x, -Y * y, Y]);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivot = r;
      }
    }
    if (maxAbs < 1e-8) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const diagVal = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= diagVal;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }

  return [
    M[0][8],
    M[1][8],
    M[2][8],
    M[3][8],
    M[4][8],
    M[5][8],
    M[6][8],
    M[7][8],
    1,
  ];
}

function sampleBilinearChannel(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  sx: number,
  sy: number,
  channel: number
): number {
  const cx = clampVal(sx, 0, width - 1);
  const cy = clampVal(sy, 0, height - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;

  const i00 = (y0 * width + x0) * 4 + channel;
  const i10 = (y0 * width + x1) * 4 + channel;
  const i01 = (y1 * width + x0) * 4 + channel;
  const i11 = (y1 * width + x1) * 4 + channel;

  const top = src[i00] * (1 - fx) + src[i10] * fx;
  const bot = src[i01] * (1 - fx) + src[i11] * fx;
  return top * (1 - fy) + bot * fy;
}

/**
 * Non-destructive Geometry & Lens Correction pixel pass:
 * - Straighten (rotation + optional auto edge-fit crop compensation)
 * - Vertical & horizontal keystone perspective correction
 * - 4-point corner-pin Homography rectification
 * - Brown-Conrady radial lens distortion correction
 * - Radial chromatic aberration correction (aligning R/B radial scales to G)
 * - Radial vignette lift / darken
 */
export function applyGeometryAndLensToPixels(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  geometry: GeometryConfig
): void {
  if (isGeometryNeutral(geometry) || width < 2 || height < 2) {
    dst.set(src);
    return;
  }

  const autoCrop = geometry.autoCropCompensate !== false;
  const rad = (-geometry.straighten * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  const absCos = Math.abs(cosA);
  const absSin = Math.abs(sinA);
  const straightenScale =
    autoCrop && Math.abs(geometry.straighten) > 0.01
      ? Math.max(
          (width * absCos + height * absSin) / Math.max(1, width),
          (width * absSin + height * absCos) / Math.max(1, height)
        )
      : 1;

  const kDist = (geometry.distortion / 100) * 0.28;
  const distZoom = autoCrop && kDist > 0 ? 1 / (1 + kDist * 0.72) : 1;

  const vKey = (geometry.vertical / 100) * 0.34;
  const hKey = (geometry.horizontal / 100) * 0.34;
  const perspectiveScale = autoCrop
    ? 1 + Math.abs(vKey) + Math.abs(hKey)
    : 1;

  const totalInvZoom = (1 / (straightenScale * perspectiveScale)) * distZoom;
  const caShift = (geometry.chromaticAberration / 100) * 0.0085;
  const vigAmt = geometry.vignette / 100;

  const homography =
    geometry.fourPoint && !isFourPointIdentity(geometry.fourPoint)
      ? solveQuadHomography(geometry.fourPoint)
      : null;

  const halfW = width * 0.5;
  const halfH = height * 0.5;
  const normScaleX = halfW || 1;
  const normScaleY = halfH || 1;

  for (let y = 0; y < height; y++) {
    const ny0 = (y - halfH) / normScaleY;
    for (let x = 0; x < width; x++) {
      const nx0 = (x - halfW) / normScaleX;
      const outIdx = (y * width + x) * 4;

      // 1) Scale compensation & straighten inverse rotation (in pixel-aspect-aware space)
      const px = nx0 * normScaleX * totalInvZoom;
      const py = ny0 * normScaleY * totalInvZoom;
      const rx = (px * cosA - py * sinA) / normScaleX;
      const ry = (px * sinA + py * cosA) / normScaleY;

      // 2) Vertical & Horizontal perspective keystone inverse mapping
      const denom = Math.max(0.28, 1 + vKey * ry + hKey * rx);
      let kx = rx / denom;
      let ky = ry / denom;

      // 2B) 4-Point Homography warp (maps output [0,1]^2 -> quad in source)
      if (homography) {
        const u = (kx + 1) * 0.5;
        const v = (ky + 1) * 0.5;
        const hw = homography[6] * u + homography[7] * v + homography[8];
        if (Math.abs(hw) > 1e-6) {
          const su = (homography[0] * u + homography[1] * v + homography[2]) / hw;
          const sv = (homography[3] * u + homography[4] * v + homography[5]) / hw;
          kx = su * 2 - 1;
          ky = sv * 2 - 1;
        }
      }

      // 3) Radial lens distortion inverse model
      const r2 = kx * kx + ky * ky;
      const radialFactor = 1 + kDist * r2;
      const gx = kx * radialFactor;
      const gy = ky * radialFactor;

      const srcGx = gx * normScaleX + halfW;
      const srcGy = gy * normScaleY + halfH;

      // Pixels falling outside original frame become clean transparent edges (visible when autoCropCompensate=false)
      if (srcGx < -0.5 || srcGx > width - 0.5 || srcGy < -0.5 || srcGy > height - 0.5) {
        dst[outIdx] = 0;
        dst[outIdx + 1] = 0;
        dst[outIdx + 2] = 0;
        dst[outIdx + 3] = 0;
        continue;
      }

      const gVal = sampleBilinearChannel(src, width, height, srcGx, srcGy, 1);
      const aVal = sampleBilinearChannel(src, width, height, srcGx, srcGy, 3);

      let rVal: number;
      let bVal: number;
      if (caShift > 0.0001) {
        const srcRx = gx * (1 - caShift) * normScaleX + halfW;
        const srcRy = gy * (1 - caShift) * normScaleY + halfH;
        const srcBx = gx * (1 + caShift) * normScaleX + halfW;
        const srcBy = gy * (1 + caShift) * normScaleY + halfH;
        rVal = sampleBilinearChannel(src, width, height, srcRx, srcRy, 0);
        bVal = sampleBilinearChannel(src, width, height, srcBx, srcBy, 2);
      } else {
        rVal = sampleBilinearChannel(src, width, height, srcGx, srcGy, 0);
        bVal = sampleBilinearChannel(src, width, height, srcGx, srcGy, 2);
      }

      // 4) Vignette correction (+ lifts corners to remove lens falloff, - adds dark vignette)
      if (Math.abs(vigAmt) > 0.005) {
        const cornerR2 = clampVal((nx0 * nx0 + ny0 * ny0) * 0.5, 0, 1.35);
        const vigFactor =
          vigAmt > 0
            ? 1 + vigAmt * 0.75 * Math.pow(cornerR2, 1.25)
            : Math.max(0.1, 1 + vigAmt * 0.72 * Math.pow(cornerR2, 1.3));
        rVal *= vigFactor;
        const gScaled = gVal * vigFactor;
        bVal *= vigFactor;
        dst[outIdx] = clampU8(rVal);
        dst[outIdx + 1] = clampU8(gScaled);
        dst[outIdx + 2] = clampU8(bVal);
      } else {
        dst[outIdx] = clampU8(rVal);
        dst[outIdx + 1] = clampU8(gVal);
        dst[outIdx + 2] = clampU8(bVal);
      }
      dst[outIdx + 3] = clampU8(aVal);
    }
  }
}

/**
 * Non-destructive Photo Retouching pixel pass:
 * - Heal: neighborhood ring texture/color interpolation to remove dust & blemishes without AI
 * - Clone: copies pixels from user-specified sourceOffset with feathered edges
 * - Blur: local Gaussian-weighted smoothing
 * - Sharpen: local high-pass detail crispness
 */
export function applyRetouchStrokesToPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  strokes: RetouchStroke[]
): void {
  if (!strokes || strokes.length === 0 || width < 4 || height < 4) return;
  const maxDim = Math.max(width, height);

  for (const stroke of strokes) {
    if (!stroke.points || stroke.points.length === 0) continue;
    const radius = Math.max(2, Math.round((stroke.size / 1000) * maxDim * 0.5));
    const featherNorm = clampVal(stroke.feather / 100, 0.1, 0.95);
    const innerRadius = radius * (1 - featherNorm);
    const opacity = clampVal(stroke.opacity, 0.05, 1);

    // Compute bounding box of the stroke in pixel coordinates
    let minX = width - 1;
    let minY = height - 1;
    let maxX = 0;
    let maxY = 0;

    const pxPoints = stroke.points.map((p) => {
      const px = p.x * (width - 1);
      const py = p.y * (height - 1);
      if (px - radius < minX) minX = Math.floor(px - radius);
      if (py - radius < minY) minY = Math.floor(py - radius);
      if (px + radius > maxX) maxX = Math.ceil(px + radius);
      if (py + radius > maxY) maxY = Math.ceil(py + radius);
      return { x: px, y: py };
    });

    minX = clampVal(minX, 1, width - 2);
    minY = clampVal(minY, 1, height - 2);
    maxX = clampVal(maxX, 1, width - 2);
    maxY = clampVal(maxY, 1, height - 2);

    // Snapshot unmodified buffer before applying this stroke so intra-stroke samples stay clean
    const snapshot = new Uint8ClampedArray(rgba);

    // For heal brush, compute clean ring sample offsets outside the stroke boundary
    let healRingPoints: Array<{ x: number; y: number }> = [];
    if (stroke.tool === 'heal') {
      const ringRadius = Math.max(radius + 3, Math.round(radius * 1.45));
      const c = pxPoints[Math.floor(pxPoints.length / 2)];
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        const rx = clampVal(Math.round(c.x + Math.cos(ang) * ringRadius), 1, width - 2);
        const ry = clampVal(Math.round(c.y + Math.sin(ang) * ringRadius), 1, height - 2);
        healRingPoints.push({ x: rx, y: ry });
      }
    }

    const cloneDx = stroke.sourceOffset ? stroke.sourceOffset.dx * (width - 1) : 0;
    const cloneDy = stroke.sourceOffset ? stroke.sourceOffset.dy * (height - 1) : 0;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        // Compute minimum distance from pixel (x, y) to stroke polyline
        let minDist = Infinity;
        for (let i = 0; i < pxPoints.length; i++) {
          const p = pxPoints[i];
          const d = Math.hypot(x - p.x, y - p.y);
          if (d < minDist) minDist = d;
          if (i > 0) {
            const prev = pxPoints[i - 1];
            const sx = p.x - prev.x;
            const sy = p.y - prev.y;
            const lenSq = sx * sx + sy * sy;
            if (lenSq > 0.5) {
              const t = clampVal(((x - prev.x) * sx + (y - prev.y) * sy) / lenSq, 0, 1);
              const segD = Math.hypot(x - (prev.x + sx * t), y - (prev.y + sy * t));
              if (segD < minDist) minDist = segD;
            }
          }
        }

        if (minDist > radius) continue;
        const maskAlpha = (1 - smoothstep01(innerRadius, radius, minDist)) * opacity;
        if (maskAlpha <= 0.005) continue;

        const idx = (y * width + x) * 4;
        if (snapshot[idx + 3] === 0) continue;

        if (stroke.tool === 'clone') {
          const sx = clampVal(x + cloneDx, 0, width - 1);
          const sy = clampVal(y + cloneDy, 0, height - 1);
          const sr = sampleBilinearChannel(snapshot, width, height, sx, sy, 0);
          const sg = sampleBilinearChannel(snapshot, width, height, sx, sy, 1);
          const sb = sampleBilinearChannel(snapshot, width, height, sx, sy, 2);
          rgba[idx] = clampU8(snapshot[idx] + (sr - snapshot[idx]) * maskAlpha);
          rgba[idx + 1] = clampU8(snapshot[idx + 1] + (sg - snapshot[idx + 1]) * maskAlpha);
          rgba[idx + 2] = clampU8(snapshot[idx + 2] + (sb - snapshot[idx + 2]) * maskAlpha);
        } else if (stroke.tool === 'heal') {
          // Inverse-distance weighted interpolation from clean surrounding ring pixels + subtle local texture match
          let sumR = 0;
          let sumG = 0;
          let sumB = 0;
          let wSum = 0;
          for (let k = 0; k < healRingPoints.length; k++) {
            const rp = healRingPoints[k];
            const distSq = Math.max(1, (x - rp.x) ** 2 + (y - rp.y) ** 2);
            const w = 1 / distSq;
            const ri = (rp.y * width + rp.x) * 4;
            sumR += snapshot[ri] * w;
            sumG += snapshot[ri + 1] * w;
            sumB += snapshot[ri + 2] * w;
            wSum += w;
          }
          if (wSum > 0) {
            const hr = sumR / wSum;
            const hg = sumG / wSum;
            const hb = sumB / wSum;
            rgba[idx] = clampU8(snapshot[idx] + (hr - snapshot[idx]) * maskAlpha);
            rgba[idx + 1] = clampU8(snapshot[idx + 1] + (hg - snapshot[idx + 1]) * maskAlpha);
            rgba[idx + 2] = clampU8(snapshot[idx + 2] + (hb - snapshot[idx + 2]) * maskAlpha);
          }
        } else if (stroke.tool === 'blur') {
          const kRad = 2;
          let br = 0;
          let bg = 0;
          let bb = 0;
          let count = 0;
          for (let ky = -kRad; ky <= kRad; ky++) {
            const sy = clampVal(y + ky, 0, height - 1);
            for (let kx = -kRad; kx <= kRad; kx++) {
              const sx = clampVal(x + kx, 0, width - 1);
              const si = (sy * width + sx) * 4;
              br += snapshot[si];
              bg += snapshot[si + 1];
              bb += snapshot[si + 2];
              count++;
            }
          }
          const avgR = br / count;
          const avgG = bg / count;
          const avgB = bb / count;
          rgba[idx] = clampU8(snapshot[idx] + (avgR - snapshot[idx]) * maskAlpha);
          rgba[idx + 1] = clampU8(snapshot[idx + 1] + (avgG - snapshot[idx + 1]) * maskAlpha);
          rgba[idx + 2] = clampU8(snapshot[idx + 2] + (avgB - snapshot[idx + 2]) * maskAlpha);
        } else if (stroke.tool === 'sharpen') {
          const row = width * 4;
          for (let c = 0; c < 3; c++) {
            const center = snapshot[idx + c];
            const blur4 =
              (snapshot[idx - 4 + c] +
                snapshot[idx + 4 + c] +
                snapshot[idx - row + c] +
                snapshot[idx + row + c]) *
              0.25;
            const sharp = center + (center - blur4) * 1.15 * maskAlpha;
            rgba[idx + c] = clampU8(sharp);
          }
        }
      }
    }
  }
}

export function computeClippingStats(rgba: Uint8ClampedArray): {
  highlightRatio: number;
  shadowRatio: number;
} {
  const total = Math.floor(rgba.length / 4);
  if (total === 0) return { highlightRatio: 0, shadowRatio: 0 };
  const stride = total > 250_000 ? 2 : 1;
  let valid = 0;
  let hi = 0;
  let lo = 0;
  for (let i = 0; i < total; i += stride) {
    const idx = i * 4;
    if (rgba[idx + 3] < 16) continue;
    valid++;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    if (r >= 252 || g >= 252 || b >= 252) hi++;
    if (r <= 4 && g <= 4 && b <= 4) lo++;
  }
  if (valid === 0) return { highlightRatio: 0, shadowRatio: 0 };
  return {
    highlightRatio: hi / valid,
    shadowRatio: lo / valid,
  };
}
