import { DrawElement, MotionTrack, RefImage } from '../types';
import { getProxiedUrl } from './exportUtils';

/**
 * Standards-Compliant Multi-Frame GIF89a LZW Encoder (ported from FrameLab Studio)
 * - 252-color uniform RGB palette + NETSCAPE2.0 infinite loop block
 * - Optional 4x4 Bayer ordered dithering
 */
export class Gif89aEncoder {
  private width: number;
  private height: number;
  private delayCs: number;
  private useDither: boolean;
  private chunks: Uint8Array[] = [];
  private buf: number[] = [];
  private palette: [number, number, number][] = [];

  constructor(width: number, height: number, delayCs: number, useDither = true) {
    this.width = width;
    this.height = height;
    this.delayCs = delayCs;
    this.useDither = useDither;

    for (let r = 0; r < 6; r++) {
      for (let g = 0; g < 7; g++) {
        for (let b = 0; b < 6; b++) {
          this.palette.push([
            Math.round((r * 255) / 5),
            Math.round((g * 255) / 6),
            Math.round((b * 255) / 5),
          ]);
        }
      }
    }
    while (this.palette.length < 256) this.palette.push([0, 0, 0]);
    this.writeHeader();
  }

  private u8(v: number) {
    this.buf.push(v & 0xff);
    if (this.buf.length >= 65536) {
      this.chunks.push(new Uint8Array(this.buf));
      this.buf = [];
    }
  }
  private u16(v: number) {
    this.u8(v & 0xff);
    this.u8((v >> 8) & 0xff);
  }
  private str(s: string) {
    for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i));
  }

  private writeHeader() {
    this.str('GIF89a');
    this.u16(this.width);
    this.u16(this.height);
    this.u8(0xf7);
    this.u8(0);
    this.u8(0);

    for (let i = 0; i < 256; i++) {
      this.u8(this.palette[i][0]);
      this.u8(this.palette[i][1]);
      this.u8(this.palette[i][2]);
    }

    // NETSCAPE2.0 infinite loop
    this.u8(0x21);
    this.u8(0xff);
    this.u8(0x0b);
    this.str('NETSCAPE2.0');
    this.u8(0x03);
    this.u8(0x01);
    this.u16(0);
    this.u8(0x00);
  }

  private quantizeFrame(rgba: Uint8ClampedArray): Uint8Array {
    const w = this.width;
    const h = this.height;
    const out = new Uint8Array(w * h);
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

    let p = 0;
    let idx = 0;
    for (let y = 0; y < h; y++) {
      const rowOff = (y & 3) << 2;
      for (let x = 0; x < w; x++) {
        let r = rgba[p];
        let g = rgba[p + 1];
        let b = rgba[p + 2];
        p += 4;

        if (this.useDither) {
          const d = (bayer[rowOff + (x & 3)] - 7.5) * 2.6;
          r += d;
          g += d;
          b += d;
        }

        const ri = r <= 0 ? 0 : r >= 255 ? 5 : Math.round((r * 5) / 255);
        const gi = g <= 0 ? 0 : g >= 255 ? 6 : Math.round((g * 6) / 255);
        const bi = b <= 0 ? 0 : b >= 255 ? 5 : Math.round((b * 5) / 255);
        out[idx++] = ri * 42 + gi * 6 + bi;
      }
    }
    return out;
  }

  addFrame(rgba: Uint8ClampedArray) {
    const indices = this.quantizeFrame(rgba);

    this.u8(0x21);
    this.u8(0xf9);
    this.u8(0x04);
    this.u8(0x04);
    this.u16(this.delayCs);
    this.u8(0x00);
    this.u8(0x00);

    this.u8(0x2c);
    this.u16(0);
    this.u16(0);
    this.u16(this.width);
    this.u16(this.height);
    this.u8(0x00);

    const minCodeSize = 8;
    this.u8(minCodeSize);
    this.encodeLzw(indices, minCodeSize);
    this.u8(0x00);
  }

  private encodeLzw(indices: Uint8Array, minCodeSize: number) {
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;
    let codeSize = minCodeSize + 1;
    let nextCode = eoiCode + 1;

    const packed: number[] = [];
    let bitBuf = 0;
    let bitLen = 0;

    const emit = (code: number) => {
      bitBuf |= code << bitLen;
      bitLen += codeSize;
      while (bitLen >= 8) {
        packed.push(bitBuf & 0xff);
        bitBuf >>= 8;
        bitLen -= 8;
      }
    };

    const table = new Int32Array(4096 * 256);
    table.fill(-1);

    const resetTable = () => {
      table.fill(-1);
      codeSize = minCodeSize + 1;
      nextCode = eoiCode + 1;
    };

    emit(clearCode);
    let prefix = indices[0];

    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const slot = (prefix << 8) | k;
      const existing = table[slot];
      if (existing !== -1) {
        prefix = existing;
      } else {
        emit(prefix);
        if (nextCode < 4096) {
          table[slot] = nextCode++;
          if (nextCode > 1 << codeSize && codeSize < 12) {
            codeSize++;
          }
        } else {
          emit(clearCode);
          resetTable();
        }
        prefix = k;
      }
    }

    emit(prefix);
    emit(eoiCode);
    if (bitLen > 0) packed.push(bitBuf & 0xff);

    for (let i = 0; i < packed.length; i += 255) {
      const len = Math.min(255, packed.length - i);
      this.u8(len);
      for (let j = 0; j < len; j++) this.u8(packed[i + j]);
    }
  }

  finish(): Blob {
    this.u8(0x3b);
    if (this.buf.length > 0) {
      this.chunks.push(new Uint8Array(this.buf));
      this.buf = [];
    }
    return new Blob(this.chunks as BlobPart[], { type: 'image/gif' });
  }
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load frame image'));
    img.src = src;
  });
}

function drawElementsScaled(
  ctx: CanvasRenderingContext2D,
  elements: DrawElement[],
  scaleX: number,
  scaleY: number
) {
  for (const el of elements) {
    if (el.points.length === 0) continue;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, el.size * Math.min(scaleX, scaleY));
    ctx.strokeStyle = el.tool === 'eraser' ? '#0d0e11' : el.color;

    const start = { x: el.points[0].x * scaleX, y: el.points[0].y * scaleY };
    const end = {
      x: el.points[el.points.length - 1].x * scaleX,
      y: el.points[el.points.length - 1].y * scaleY,
    };

    if (el.tool === 'pen' || el.tool === 'eraser') {
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      for (let i = 1; i < el.points.length; i++) {
        ctx.lineTo(el.points[i].x * scaleX, el.points[i].y * scaleY);
      }
      ctx.stroke();
    } else if (el.tool === 'line') {
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    } else if (el.tool === 'arrow') {
      const angle = Math.atan2(end.y - start.y, end.x - start.x);
      const headLen = Math.max(8, ctx.lineWidth * 3);
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.lineTo(end.x - headLen * Math.cos(angle - Math.PI / 6), end.y - headLen * Math.sin(angle - Math.PI / 6));
      ctx.moveTo(end.x, end.y);
      ctx.lineTo(end.x - headLen * Math.cos(angle + Math.PI / 6), end.y - headLen * Math.sin(angle + Math.PI / 6));
      ctx.stroke();
    } else if (el.tool === 'rect') {
      ctx.strokeRect(start.x, start.y, end.x - start.x, end.y - start.y);
    } else if (el.tool === 'circle') {
      const rx = Math.abs(end.x - start.x) / 2;
      const ry = Math.abs(end.y - start.y) / 2;
      ctx.beginPath();
      ctx.ellipse((start.x + end.x) / 2, (start.y + end.y) / 2, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawTracksToCanvas(
  ctx: CanvasRenderingContext2D,
  tracks: MotionTrack[],
  orderedFrames: RefImage[],
  currentFrameId: string,
  w: number,
  h: number
) {
  for (const track of tracks) {
    if (!track.visible) continue;
    const pts = orderedFrames
      .map((f) => ({ frameId: f.id, pt: track.points[f.id] }))
      .filter((x) => Boolean(x.pt));
    if (pts.length === 0) continue;

    ctx.save();
    ctx.strokeStyle = track.color;
    ctx.fillStyle = track.color;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (pts.length > 1) {
      ctx.beginPath();
      ctx.moveTo(pts[0].pt.x * w, pts[0].pt.y * h);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].pt.x * w, pts[i].pt.y * h);
      }
      ctx.stroke();
    }

    for (const item of pts) {
      const px = item.pt.x * w;
      const py = item.pt.y * h;
      const isActive = item.frameId === currentFrameId;
      ctx.beginPath();
      ctx.arc(px, py, isActive ? 6 : 3, 0, Math.PI * 2);
      ctx.fill();
      if (isActive) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export interface ClipExportOptions {
  frames: RefImage[];
  drawingsByFrame: Record<string, DrawElement[]>;
  tracks: MotionTrack[];
  stageWidth: number;
  stageHeight: number;
  fps: number;
  width?: number;
  burnFrameNumbers?: boolean;
  includeOverlays?: boolean;
  bwMode?: boolean;
  onProgress?: (label: string, pct: number) => void;
}

export async function exportClipAsGif(opts: ClipExportOptions): Promise<void> {
  const {
    frames,
    drawingsByFrame,
    tracks,
    stageWidth,
    stageHeight,
    fps,
    width = 480,
    burnFrameNumbers = true,
    includeOverlays = true,
    bwMode = false,
    onProgress,
  } = opts;
  if (frames.length === 0) return;

  const firstImg = await loadImageElement(getProxiedUrl(frames[0].url, frames[0].pageUrl));
  const aspect = (firstImg.naturalHeight || 540) / (firstImg.naturalWidth || 960);
  const outW = width > 0 ? width : Math.min(960, firstImg.naturalWidth || 640);
  const outH = Math.max(2, Math.round(outW * aspect));
  const delayCs = Math.max(2, Math.round(100 / fps));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D unavailable');

  const encoder = new Gif89aEncoder(outW, outH, delayCs, true);

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    onProgress?.(`Encoding GIF ${i + 1}/${frames.length}`, ((i + 1) / frames.length) * 100);
    ctx.fillStyle = '#0d0e11';
    ctx.fillRect(0, 0, outW, outH);

    try {
      const img = i === 0 ? firstImg : await loadImageElement(getProxiedUrl(f.url, f.pageUrl));
      const scale = Math.min(outW / img.naturalWidth, outH / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.save();
      if (bwMode) ctx.filter = 'grayscale(100%)';
      ctx.drawImage(img, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
      ctx.restore();
    } catch {
      // skip broken frame image gracefully
    }

    if (includeOverlays) {
      drawTracksToCanvas(ctx, tracks, frames, f.id, outW, outH);
      const els = drawingsByFrame[f.id] || [];
      if (els.length > 0 && stageWidth > 0 && stageHeight > 0) {
        drawElementsScaled(ctx, els, outW / stageWidth, outH / stageHeight);
      }
    }

    if (burnFrameNumbers) {
      const tag = `#${String(i + 1).padStart(3, '0')}`;
      ctx.font = '700 13px monospace';
      const tw = ctx.measureText(tag).width;
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      ctx.fillRect(outW - tw - 14, 8, tw + 10, 20);
      ctx.fillStyle = '#fbbf24';
      ctx.fillText(tag, outW - tw - 9, 22);
    }

    encoder.addFrame(ctx.getImageData(0, 0, outW, outH).data);
    await new Promise((r) => setTimeout(r, 4));
  }

  const blob = encoder.finish();
  triggerDownload(blob, `refstudio_clip_${frames.length}f_${fps}fps.gif`);
}

export async function exportClipAsVideo(opts: ClipExportOptions): Promise<void> {
  const {
    frames,
    drawingsByFrame,
    tracks,
    stageWidth,
    stageHeight,
    fps,
    burnFrameNumbers = true,
    includeOverlays = true,
    bwMode = false,
    onProgress,
  } = opts;
  if (frames.length === 0) return;

  const firstImg = await loadImageElement(getProxiedUrl(frames[0].url, frames[0].pageUrl));
  const outW = Math.min(1280, firstImg.naturalWidth || 960);
  const outH = Math.max(2, Math.round(outW * ((firstImg.naturalHeight || 540) / (firstImg.naturalWidth || 960))));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  // Prefer MP4 if supported by browser/Electron, fallback to WebM
  const mime =
    [
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ].find((m) => MediaRecorder.isTypeSupported(m)) || '';

  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType: mime || undefined,
    videoBitsPerSecond: 6_000_000,
  });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  const stopped = new Promise<void>((res) => {
    recorder.onstop = () => res();
  });

  recorder.start(100);
  const frameMs = Math.max(20, Math.round(1000 / fps));

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    onProgress?.(`Recording video ${i + 1}/${frames.length}`, ((i + 1) / frames.length) * 100);
    ctx.fillStyle = '#0d0e11';
    ctx.fillRect(0, 0, outW, outH);

    try {
      const img = i === 0 ? firstImg : await loadImageElement(getProxiedUrl(f.url, f.pageUrl));
      const scale = Math.min(outW / img.naturalWidth, outH / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.save();
      if (bwMode) ctx.filter = 'grayscale(100%)';
      ctx.drawImage(img, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
      ctx.restore();
    } catch {
      // skip
    }

    if (includeOverlays) {
      drawTracksToCanvas(ctx, tracks, frames, f.id, outW, outH);
      const els = drawingsByFrame[f.id] || [];
      if (els.length > 0 && stageWidth > 0 && stageHeight > 0) {
        drawElementsScaled(ctx, els, outW / stageWidth, outH / stageHeight);
      }
    }

    if (burnFrameNumbers) {
      const tag = `#${String(i + 1).padStart(3, '0')}`;
      ctx.font = '700 16px monospace';
      const tw = ctx.measureText(tag).width;
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      ctx.fillRect(outW - tw - 20, 12, tw + 12, 24);
      ctx.fillStyle = '#fbbf24';
      ctx.fillText(tag, outW - tw - 14, 29);
    }

    await new Promise((r) => setTimeout(r, frameMs));
  }

  recorder.stop();
  await stopped;

  const ext = mime.includes('mp4') ? 'mp4' : 'webm';
  const blob = new Blob(chunks, { type: mime || 'video/webm' });
  triggerDownload(blob, `refstudio_cut_${frames.length}f_${fps}fps.${ext}`);
}

export async function exportContactSheetPng(
  frames: RefImage[],
  onProgress?: (label: string, pct: number) => void
): Promise<void> {
  if (frames.length === 0) return;
  const cols = 4;
  const rows = Math.ceil(frames.length / cols);
  const tw = 280;
  const th = 165;
  const pad = 10;

  const canvas = document.createElement('canvas');
  canvas.width = cols * (tw + pad) + pad;
  canvas.height = rows * (th + 22 + pad) + pad + 36;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#0b0d12';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 14px monospace';
  ctx.fillText(`REFSTUDIO CONTACT SHEET • ${frames.length} FRAMES`, pad, 24);

  for (let i = 0; i < frames.length; i++) {
    onProgress?.(`Building sheet ${i + 1}/${frames.length}`, ((i + 1) / frames.length) * 100);
    const c = i % cols;
    const r = Math.floor(i / cols);
    const x = pad + c * (tw + pad);
    const y = 36 + pad + r * (th + 22 + pad);

    ctx.fillStyle = '#15171c';
    ctx.fillRect(x, y, tw, th + 20);
    try {
      const img = await loadImageElement(getProxiedUrl(frames[i].url, frames[i].pageUrl));
      const scale = Math.min(tw / img.naturalWidth, th / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.drawImage(img, x + (tw - dw) / 2, y + (th - dh) / 2, dw, dh);
    } catch {
      // skip
    }
    ctx.fillStyle = '#fbbf24';
    ctx.font = '700 11px monospace';
    ctx.fillText(`FRM #${String(i + 1).padStart(3, '0')}`, x + 6, y + th + 14);
  }

  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  if (blob) triggerDownload(blob, `refstudio_contact_sheet_${frames.length}f.png`);
}
