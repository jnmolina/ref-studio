import { RefImage } from '../types';
import { isStaticHost } from './clientSearch';

export interface VideoExtractOptions {
  fps?: number;
  maxFrames?: number;
  startSec?: number;
  endSec?: number;
  onProgress?: (done: number, total: number) => void;
}

export function parseTimestampToSeconds(raw: string): number | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  const parts = s.split(':').map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return undefined;
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return undefined;
}

export async function resolveVideoSource(rawUrl: string): Promise<{
  proxiedUrl: string;
  pageUrl: string;
  title: string;
}> {
  if (isStaticHost()) {
    return {
      proxiedUrl: rawUrl,
      pageUrl: rawUrl,
      title: rawUrl.split('/').filter(Boolean).pop() || 'Video Study',
    };
  }
  const res = await fetch(`/api/video-resolve?url=${encodeURIComponent(rawUrl)}`);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Could not resolve video URL.');
  }
  const proxiedUrl = `/api/video-proxy?url=${encodeURIComponent(data.videoUrl)}&ref=${encodeURIComponent(
    data.pageUrl || data.videoUrl
  )}`;
  let title = 'Video Study';
  try {
    const pathname = new URL(data.videoUrl).pathname;
    const base = pathname.split('/').filter(Boolean).pop();
    if (base) title = base;
  } catch {
    // ignore
  }
  return { proxiedUrl, pageUrl: data.pageUrl || rawUrl, title };
}

/**
 * Extracts frames from a video source (proxied URL, bridge URL, or local objectURL) in memory.
 * Downloads remote/bridge URLs into a local Blob first so browser seeking is 100% byte-range accurate.
 */
export async function extractVideoFrames(
  videoSrc: string,
  title: string,
  pageUrl?: string,
  options: VideoExtractOptions = {}
): Promise<RefImage[]> {
  const fps = options.fps ?? 8;
  const maxFrames = options.maxFrames ?? 60;

  let effectiveSrc = videoSrc;
  let ownedBlobUrl: string | null = null;
  if (!videoSrc.startsWith('blob:') && !videoSrc.startsWith('data:')) {
    const resp = await fetch(videoSrc);
    if (!resp.ok) {
      throw new Error(`Could not load video stream (HTTP ${resp.status}).`);
    }
    const vidBlob = await resp.blob();
    ownedBlobUrl = URL.createObjectURL(vidBlob);
    effectiveSrc = ownedBlobUrl;
  }

  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = effectiveSrc;

  try {
    await new Promise<void>((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error('Browser could not decode this video format or stream.'));
      };
      const cleanup = () => {
        video.removeEventListener('loadeddata', onLoaded);
        video.removeEventListener('error', onErr);
      };
      video.addEventListener('loadeddata', onLoaded);
      video.addEventListener('error', onErr);
      video.load();
    });

    let duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (!Number.isFinite(video.duration) || duration === 0) {
      await new Promise<void>((resolve) => {
        const onDur = () => {
          if (Number.isFinite(video.duration) && video.duration > 0) {
            video.removeEventListener('durationchange', onDur);
            video.removeEventListener('timeupdate', onDur);
            resolve();
          }
        };
        video.addEventListener('durationchange', onDur);
        video.addEventListener('timeupdate', onDur);
        video.currentTime = 1e101;
        setTimeout(resolve, 1500);
      });
      video.currentTime = 0;
      duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    }

    if (duration === 0 || video.videoWidth === 0 || video.videoHeight === 0) {
      throw new Error('Video has invalid duration or dimensions.');
    }

    const rangeStart = Math.max(0, Math.min(duration - 0.05, options.startSec ?? 0));
    const rangeEnd =
      options.endSec !== undefined && options.endSec > rangeStart
        ? Math.min(duration, options.endSec)
        : duration;
    const span = Math.max(0.1, rangeEnd - rangeStart);

    const rawCount = Math.max(1, Math.floor(span * fps));
    const totalFrames = Math.min(maxFrames, rawCount);
    const step = totalFrames > 1 ? span / totalFrames : 0;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    const frames: RefImage[] = [];
    const batchId = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    for (let i = 0; i < totalFrames; i++) {
      const t = Math.min(rangeEnd - 0.02, rangeStart + i * step);
      await new Promise<void>((resolve) => {
        let doneFlag = false;
        const finish = () => {
          if (doneFlag) return;
          doneFlag = true;
          video.removeEventListener('seeked', onSeeked);
          video.removeEventListener('error', finish);
          resolve();
        };
        const onSeeked = () => {
          if (typeof (video as any).requestVideoFrameCallback === 'function') {
            (video as any).requestVideoFrameCallback(() => finish());
            setTimeout(finish, 70);
          } else {
            setTimeout(finish, 25);
          }
        };
        video.addEventListener('seeked', onSeeked);
        video.addEventListener('error', finish);
        video.currentTime = Math.max(0, t);
        setTimeout(finish, 500);
      });

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.92)
      );

      if (blob) {
        const blobUrl = URL.createObjectURL(blob);
        frames.push({
          id: `vid-${batchId}-f${i + 1}`,
          url: blobUrl,
          pageUrl,
          thumbnail: blobUrl,
          title: `${title} — ${t.toFixed(2)}s (F${i + 1}/${totalFrames})`,
          width: canvas.width,
          height: canvas.height,
          source: 'video-frame',
          addedAt: Date.now(),
        });
      }

      options.onProgress?.(i + 1, totalFrames);
    }

    return frames;
  } finally {
    video.src = '';
    if (ownedBlobUrl) URL.revokeObjectURL(ownedBlobUrl);
  }
}

export interface ScreenRecorderHandle {
  stop: () => void;
  promise: Promise<Blob>;
}

/**
 * Records a browser tab or window at full native framerate via MediaRecorder
 * (does not throttle when RefStudio is in a background tab).
 */
export async function startScreenCapture(): Promise<ScreenRecorderHandle> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error('Screen/tab capture is not supported in this browser.');
  }

  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 30, max: 30 } },
    audio: false,
  });

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : 'video/webm';

  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 6_000_000,
  });
  const chunks: BlobPart[] = [];

  const promise = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    recorder.onerror = () => {
      stream.getTracks().forEach((t) => t.stop());
      reject(new Error('Screen recording failed.'));
    };
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      resolve(new Blob(chunks, { type: mimeType }));
    };
  });

  const [videoTrack] = stream.getVideoTracks();
  if (videoTrack) {
    videoTrack.onended = () => {
      if (recorder.state !== 'inactive') recorder.stop();
    };
  }

  recorder.start(250);

  return {
    stop: () => {
      if (recorder.state !== 'inactive') recorder.stop();
    },
    promise,
  };
}
