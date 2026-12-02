import { DrawElement, MotionTrack, Point, RefImage } from '../types';
import { getProxiedUrl } from './exportUtils';

function loadFrameGrayscale(
  imgUrl: string,
  pageUrl: string | undefined,
  workW: number,
  workH: number,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D
): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, workW, workH);
      const scale = Math.min(workW / img.naturalWidth, workH / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.drawImage(img, (workW - dw) / 2, (workH - dh) / 2, dw, dh);
      const rgba = ctx.getImageData(0, 0, workW, workH).data;
      const gray = new Float32Array(workW * workH);
      for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
        gray[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
      }
      resolve(gray);
    };
    img.onerror = () => reject(new Error('Could not decode frame for tracking'));
    img.src = getProxiedUrl(imgUrl, pageUrl);
  });
}

function extractZeroMeanPatch(
  gray: Float32Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  half: number
): Float32Array {
  const size = half * 2 + 1;
  const patch = new Float32Array(size * size);
  let sum = 0;
  let idx = 0;
  for (let dy = -half; dy <= half; dy++) {
    const y = Math.max(0, Math.min(h - 1, Math.round(cy + dy)));
    for (let dx = -half; dx <= half; dx++) {
      const x = Math.max(0, Math.min(w - 1, Math.round(cx + dx)));
      const v = gray[y * w + x];
      patch[idx++] = v;
      sum += v;
    }
  }
  const mean = sum / patch.length;
  for (let i = 0; i < patch.length; i++) patch[i] -= mean;
  return patch;
}

/**
 * Kinovea-inspired 2D optical template tracker.
 * Tracks a normalized point (0..1) forward from startIndex through endIndex
 * using zero-mean Sum of Absolute Differences (illumination-invariant) with momentum prediction.
 */
export async function autoTrackPointForward(
  frames: RefImage[],
  startIndex: number,
  endIndex: number,
  startPointNorm: Point,
  onProgress?: (done: number, total: number) => void
): Promise<Record<string, Point>> {
  const workW = 480;
  const workH = 270;
  const patchHalf = 9; // 19x19 template
  const searchRadius = 28; // ±28px search window per frame

  const canvas = document.createElement('canvas');
  canvas.width = workW;
  canvas.height = workH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D unavailable');

  const tracked: Record<string, Point> = {};
  const clampedStart = Math.max(0, Math.min(frames.length - 1, startIndex));
  const clampedEnd = Math.max(clampedStart, Math.min(frames.length - 1, endIndex));
  const totalSteps = Math.max(1, clampedEnd - clampedStart);

  let curX = startPointNorm.x * workW;
  let curY = startPointNorm.y * workH;
  let vx = 0;
  let vy = 0;

  tracked[frames[clampedStart].id] = { x: startPointNorm.x, y: startPointNorm.y };

  let prevGray = await loadFrameGrayscale(
    frames[clampedStart].url,
    frames[clampedStart].pageUrl,
    workW,
    workH,
    canvas,
    ctx
  );
  let template = extractZeroMeanPatch(prevGray, workW, workH, curX, curY, patchHalf);

  for (let i = clampedStart + 1; i <= clampedEnd; i++) {
    onProgress?.(i - clampedStart, totalSteps);
    const nextGray = await loadFrameGrayscale(
      frames[i].url,
      frames[i].pageUrl,
      workW,
      workH,
      canvas,
      ctx
    );

    // Predict center with damped velocity
    const predX = Math.max(patchHalf, Math.min(workW - patchHalf - 1, curX + vx * 0.6));
    const predY = Math.max(patchHalf, Math.min(workH - patchHalf - 1, curY + vy * 0.6));

    let bestScore = Infinity;
    let bestX = predX;
    let bestY = predY;

    const minX = Math.max(patchHalf, Math.round(predX - searchRadius));
    const maxX = Math.min(workW - patchHalf - 1, Math.round(predX + searchRadius));
    const minY = Math.max(patchHalf, Math.round(predY - searchRadius));
    const maxY = Math.min(workH - patchHalf - 1, Math.round(predY + searchRadius));

    // Coarse 2px grid search first, then 1px local refinement
    for (let sy = minY; sy <= maxY; sy += 2) {
      for (let sx = minX; sx <= maxX; sx += 2) {
        const cand = extractZeroMeanPatch(nextGray, workW, workH, sx, sy, patchHalf);
        let sad = 0;
        for (let k = 0; k < template.length; k++) {
          sad += Math.abs(template[k] - cand[k]);
        }
        // Gentle distance regularization to avoid jumping to distant similar textures
        const distPenalty = Math.hypot(sx - predX, sy - predY) * 14;
        const score = sad + distPenalty;
        if (score < bestScore) {
          bestScore = score;
          bestX = sx;
          bestY = sy;
        }
      }
    }

    // 1px refinement around best coarse match
    const refMinX = Math.max(patchHalf, bestX - 2);
    const refMaxX = Math.min(workW - patchHalf - 1, bestX + 2);
    const refMinY = Math.max(patchHalf, bestY - 2);
    const refMaxY = Math.min(workH - patchHalf - 1, bestY + 2);

    for (let sy = refMinY; sy <= refMaxY; sy++) {
      for (let sx = refMinX; sx <= refMaxX; sx++) {
        const cand = extractZeroMeanPatch(nextGray, workW, workH, sx, sy, patchHalf);
        let sad = 0;
        for (let k = 0; k < template.length; k++) {
          sad += Math.abs(template[k] - cand[k]);
        }
        const distPenalty = Math.hypot(sx - predX, sy - predY) * 14;
        const score = sad + distPenalty;
        if (score < bestScore) {
          bestScore = score;
          bestX = sx;
          bestY = sy;
        }
      }
    }

    vx = bestX - curX;
    vy = bestY - curY;
    curX = bestX;
    curY = bestY;

    tracked[frames[i].id] = {
      x: Math.max(0, Math.min(1, curX / workW)),
      y: Math.max(0, Math.min(1, curY / workH)),
    };

    // Adaptive template blend (70% previous, 30% new) to handle rotation/scale smoothly
    const fresh = extractZeroMeanPatch(nextGray, workW, workH, curX, curY, patchHalf);
    for (let k = 0; k < template.length; k++) {
      template[k] = template[k] * 0.7 + fresh[k] * 0.3;
    }
    prevGray = nextGray;

    if ((i - clampedStart) % 3 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  return tracked;
}

/**
 * Bakes a MotionTrack into editable DrawElement strokes (trajectory curve + spacing dots + end arrow)
 * that can be saved onto the drawover layer.
 */
export function bakeTrackToDrawElements(
  track: MotionTrack,
  orderedFrames: RefImage[],
  stageWidth: number,
  stageHeight: number,
  includeSpacingDots = true
): DrawElement[] {
  const pts: Point[] = [];
  for (const f of orderedFrames) {
    const p = track.points[f.id];
    if (p) {
      pts.push({ x: p.x * stageWidth, y: p.y * stageHeight });
    }
  }
  if (pts.length === 0) return [];

  const elements: DrawElement[] = [];

  // 1. Main trajectory polyline (as a pen stroke)
  if (pts.length >= 2) {
    elements.push({
      id: `baked-path-${track.id}-${Date.now()}`,
      tool: 'pen',
      color: track.color,
      size: 3,
      points: pts,
    });

    // Direction arrow on the final segment
    const prev = pts[pts.length - 2];
    const last = pts[pts.length - 1];
    elements.push({
      id: `baked-arrow-${track.id}-${Date.now()}`,
      tool: 'arrow',
      color: track.color,
      size: 3,
      points: [prev, last],
    });
  }

  // 2. Spacing dots at every tracked keyframe (shows animation spacing / slow-in & slow-out)
  if (includeSpacingDots) {
    pts.forEach((pt, idx) => {
      const r = idx === 0 || idx === pts.length - 1 ? 5 : 3;
      elements.push({
        id: `baked-dot-${track.id}-${idx}-${Date.now()}`,
        tool: 'circle',
        color: track.color,
        size: 2,
        points: [
          { x: pt.x - r, y: pt.y - r },
          { x: pt.x + r, y: pt.y + r },
        ],
      });
    });
  }

  return elements;
}
