import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  CropRect,
  DrawElement,
  DrawTool,
  GifMode,
  GoldenSite,
  GridSettings,
  MotionTrack,
  MoveTarget,
  OnionSkinSettings,
  Point,
  RefImage,
  TransformSettings,
} from './types';
import { TopBar } from './components/TopBar';
import { ToolSidebar } from './components/ToolSidebar';
import { RightInspector } from './components/RightInspector';
import { CanvasStage } from './components/CanvasStage';
import { TimelineBar } from './components/TimelineBar';
import { ArchiveDrawer } from './components/ArchiveDrawer';
import { GoldenListModal } from './components/GoldenListModal';
import {
  downloadAllAsZip,
  downloadCanvasComposite,
  downloadSingleImage,
} from './utils/exportUtils';
import {
  decodeSessionFromHash,
  encodeSessionToHash,
  exportSessionFile,
  ShareableSession,
} from './utils/sessionShare';
import { extractGifFrames } from './utils/gifExtractor';
import {
  extractVideoFrames,
  parseTimestampToSeconds,
  resolveVideoSource,
  ScreenRecorderHandle,
  startScreenCapture,
} from './utils/videoExtractor';
import {
  clientExtractUrlImages,
  clientFetchPinterest,
  clientSearchImages,
  detectInputKind,
  isStaticHost,
  shuffleArray,
} from './utils/clientSearch';
import {
  exportClipAsGif,
  exportClipAsVideo,
  exportContactSheetPng,
} from './utils/gifEncoder';
import {
  autoTrackPointForward,
  bakeTrackToDrawElements,
} from './utils/motionTracker';
import {
  BridgeStatus,
  detectYtBridge,
  downloadRefStudioBridgeScript,
  downloadYoutubeViaBridge,
} from './utils/ytBridge';

const TRACK_COLORS = ['#38bdf8', '#f59e0b', '#f43f5e', '#4ade80', '#c084fc', '#fb7185'];

const DEFAULT_TRANSFORM: TransformSettings = {
  zoom: 1,
  panX: 0,
  panY: 0,
  rotate: 0,
  flipH: false,
  flipV: false,
  skewX: 0,
  skewY: 0,
  tiltX: 0,
  tiltY: 0,
};

const DEFAULT_CROP: CropRect = { top: 0, right: 0, bottom: 0, left: 0 };

export function App() {
  const [query, setQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [provider, setProvider] = useState('');

  // Ephemeral session images (never stored on disk)
  const [images, setImages] = useState<RefImage[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);

  // Slideshow timer (30s to 300s)
  const [intervalSec, setIntervalSec] = useState(60);
  const [timeRemainingSec, setTimeRemainingSec] = useState(60);
  const [isPlaying, setIsPlaying] = useState(false);

  // Optional Google CSE creds in memory
  const [googleApiKey, setGoogleApiKey] = useState('');
  const [googleCx, setGoogleCx] = useState('');
  const [safeSearch, setSafeSearch] = useState(true);
  const [gifMode, setGifMode] = useState<GifMode>('exclude');

  // Drawover state per image id
  const [activeTool, setActiveTool] = useState<DrawTool>('pen');
  const [color, setColor] = useState('#ff4d4f');
  const [brushSize, setBrushSize] = useState(3);
  const [drawingsByFrame, setDrawingsByFrame] = useState<Record<string, DrawElement[]>>({});

  // Visual study controls
  const [imageOpacity, setImageOpacity] = useState(1);
  const [drawOpacity, setDrawOpacity] = useState(1);
  const [bwMode, setBwMode] = useState(false);
  const [contrast, setContrast] = useState(100);
  const [grid, setGrid] = useState<GridSettings>({
    enabled: false,
    divisions: 6,
    opacity: 0.35,
    color: '#38bdf8',
  });
  const [onion, setOnion] = useState<OnionSkinSettings>({
    showBefore: false,
    showAfter: false,
    opacity: 0.3,
    tinted: true,
  });
  const [transform, setTransform] = useState<TransformSettings>(DEFAULT_TRANSFORM);
  const [moveTarget, setMoveTarget] = useState<MoveTarget>('main');
  const [frameOffsets, setFrameOffsets] = useState<Record<string, Point>>({});
  const [crop, setCrop] = useState<CropRect>(DEFAULT_CROP);

  // UI drawers & export
  const [showArchive, setShowArchive] = useState(false);
  const [exportProgress, setExportProgress] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [pendingSearchTerm, setPendingSearchTerm] = useState<string | null>(null);
  const [gifExtractProgress, setGifExtractProgress] = useState<string | null>(null);
  const [motionFps, setMotionFps] = useState<number | null>(null);
  const [preferredMotionFps, setPreferredMotionFps] = useState<number>(12);
  const [motionSpeed, setMotionSpeed] = useState<number>(1);
  const [extremeIds, setExtremeIds] = useState<Record<string, boolean>>({});
  const [extremesOnly, setExtremesOnly] = useState(false);

  // Video Motion Study modal
  const [showVideoModal, setShowVideoModal] = useState(false);
  const [videoUrlInput, setVideoUrlInput] = useState('');
  const [videoFps, setVideoFps] = useState(8);
  const [videoMaxFrames, setVideoMaxFrames] = useState(150);
  const [videoProgress, setVideoProgress] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [isRecordingScreen, setIsRecordingScreen] = useState(false);
  const screenRecorderRef = useRef<ScreenRecorderHandle | null>(null);

  // URL-only thumbs up/down preferences (no image files stored)
  const [likedUrls, setLikedUrls] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('refstudio_liked_urls') || '{}');
    } catch {
      return {};
    }
  });
  const [dislikedUrls, setDislikedUrls] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('refstudio_disliked_urls') || '{}');
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('refstudio_liked_urls', JSON.stringify(likedUrls));
    } catch {
      // ignore storage quota errors
    }
  }, [likedUrls]);

  useEffect(() => {
    try {
      localStorage.setItem('refstudio_disliked_urls', JSON.stringify(dislikedUrls));
    } catch {
      // ignore storage quota errors
    }
  }, [dislikedUrls]);

  // Golden List of favorite reference sites (URL/domain list only)
  const [goldenSites, setGoldenSites] = useState<GoldenSite[]>(() => {
    const defaultSites: GoldenSite[] = [
      { id: 'gs-livlily', name: 'Living Lines Library', domain: 'livlily.blogspot.com', group: 'Animation & Model Sheets' },
      { id: 'gs-filmgrab', name: 'Film-Grab', domain: 'film-grab.com', group: 'Film & Composition' },
      { id: 'gs-1', name: 'Line of Action', domain: 'line-of-action.com', group: 'Poses & Anatomy' },
      { id: 'gs-2', name: 'QuickPoses', domain: 'quickposes.com', group: 'Poses & Anatomy' },
      { id: 'gs-3', name: 'Pinterest', domain: 'pinterest.com', group: 'General Reference' },
      { id: 'gs-4', name: 'Wikimedia Commons', domain: 'commons.wikimedia.org', group: 'Open Archive' },
    ];
    try {
      const saved = localStorage.getItem('refstudio_golden_sites');
      if (saved) {
        const parsed: GoldenSite[] = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const existingDomains = new Set(parsed.map((s) => s.domain.toLowerCase()));
          const missing = defaultSites.filter((d) => !existingDomains.has(d.domain.toLowerCase()));
          return [...missing, ...parsed];
        }
      }
    } catch {
      // ignore
    }
    return defaultSites;
  });
  const [searchScope, setSearchScope] = useState<string>('all');
  const [showGoldenModal, setShowGoldenModal] = useState(false);
  const [showInspector, setShowInspector] = useState(true);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [linkInputText, setLinkInputText] = useState('');
  const [ytStartInput, setYtStartInput] = useState('');
  const [ytEndInput, setYtEndInput] = useState('');
  const [ytBridge, setYtBridge] = useState<BridgeStatus>({ online: false, baseUrl: '' });

  useEffect(() => {
    if (showVideoModal) {
      detectYtBridge().then(setYtBridge);
    }
  }, [showVideoModal]);

  // NLE Cut Range (FrameLab Studio merge)
  const [inIndex, setInIndex] = useState(0);
  const [outIndex, setOutIndex] = useState(0);
  const [loopCut, setLoopCut] = useState(true);
  const [clipExportFps, setClipExportFps] = useState(12);
  const [clipExportProgress, setClipExportProgress] = useState<string | null>(null);

  // Motion Tracker (Kinovea / OpenCap-style)
  const [tracks, setTracks] = useState<MotionTrack[]>([]);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
  const [trackVelocityColor, setTrackVelocityColor] = useState(true);
  const [trackProgress, setTrackProgress] = useState<string | null>(null);

  // Keep IN/OUT range valid whenever images change
  useEffect(() => {
    if (images.length === 0) {
      setInIndex(0);
      setOutIndex(0);
    } else {
      setInIndex((prev) => Math.min(prev, images.length - 1));
      setOutIndex((prev) => (prev === 0 || prev >= images.length ? images.length - 1 : prev));
    }
  }, [images.length]);

  useEffect(() => {
    try {
      localStorage.setItem('refstudio_golden_sites', JSON.stringify(goldenSites));
    } catch {
      // ignore
    }
  }, [goldenSites]);

  const stageRef = useRef<HTMLDivElement>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);

  const extremeIndices = images
    .map((img, i) => (extremeIds[img.id] ? i : -1))
    .filter((i) => i !== -1);

  const currentImage = images[currentIndex] || null;
  const prevImage = (() => {
    if (extremesOnly && extremeIndices.length > 0) {
      const prevExt = [...extremeIndices].reverse().find((i) => i < currentIndex);
      return prevExt !== undefined ? images[prevExt] : null;
    }
    return currentIndex > 0 ? images[currentIndex - 1] : null;
  })();
  const nextImage = (() => {
    if (extremesOnly && extremeIndices.length > 0) {
      const nextExt = extremeIndices.find((i) => i > currentIndex);
      return nextExt !== undefined ? images[nextExt] : null;
    }
    return currentIndex < images.length - 1 ? images[currentIndex + 1] : null;
  })();

  const executeSearch = useCallback(
    async (searchTerm: string, mode: 'replace' | 'append', isRandom = false) => {
      setIsSearching(true);
      setSearchError(null);
      try {
        const headers: Record<string, string> = {};
        if (googleApiKey && googleCx) {
          headers['x-google-api-key'] = googleApiKey;
          headers['x-google-cx'] = googleCx;
        }
        const kind = detectInputKind(searchTerm);
        let scopedSites: string[] = [];
        if (searchScope === 'golden-all') {
          scopedSites = goldenSites.map((s) => s.domain);
        } else if (searchScope.startsWith('group:')) {
          const grp = searchScope.slice(6);
          scopedSites = goldenSites
            .filter((s) => (s.group || 'General') === grp)
            .map((s) => s.domain);
        } else if (searchScope.startsWith('site:')) {
          scopedSites = [searchScope.slice(5)];
        }

        let fetchedImages: RefImage[] = [];
        let activeProvider = 'web';
        const randParam = isRandom ? '&random=true' : '';

        if (kind === 'pinterest') {
          activeProvider = 'pinterest';
          if (isStaticHost()) {
            fetchedImages = await clientFetchPinterest(searchTerm, 60, isRandom);
          } else {
            try {
              const res = await fetch(
                `/api/pinterest?url=${encodeURIComponent(searchTerm)}&count=60${randParam}`
              );
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Pinterest fetch failed');
              fetchedImages = data.images || [];
            } catch {
              fetchedImages = await clientFetchPinterest(searchTerm, 60, isRandom);
            }
          }
        } else if (kind === 'image-url' || kind === 'web-url') {
          const normalizedUrl = /^https?:\/\//i.test(searchTerm.trim())
            ? searchTerm.trim()
            : `https://${searchTerm.trim()}`;
          activeProvider = kind === 'image-url' ? 'direct-link' : 'web-link';
          if (isStaticHost()) {
            fetchedImages = await clientExtractUrlImages(normalizedUrl, 50, isRandom);
          } else {
            try {
              const res = await fetch(
                `/api/extract-url?url=${encodeURIComponent(normalizedUrl)}&count=50${randParam}`
              );
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Link extraction failed');
              fetchedImages = data.images || [];
              activeProvider = data.provider || activeProvider;
            } catch {
              fetchedImages = await clientExtractUrlImages(normalizedUrl, 50, isRandom);
            }
          }
        } else if (isStaticHost()) {
          const res = await clientSearchImages({
            query: searchTerm,
            count: 40,
            safeSearch,
            gifMode,
            sites: scopedSites,
            googleApiKey,
            googleCx,
            random: isRandom,
          });
          fetchedImages = res.images;
          activeProvider = res.provider;
        } else {
          const sitesParam =
            scopedSites.length > 0 ? `&sites=${encodeURIComponent(scopedSites.join(','))}` : '';
          const res = await fetch(
            `/api/search?q=${encodeURIComponent(searchTerm)}&count=40&safe=${safeSearch}&gifs=${gifMode}${sitesParam}`,
            { headers }
          );
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Search failed');
          fetchedImages = isRandom ? shuffleArray(data.images || []) : data.images || [];
          activeProvider = data.provider || 'google';
        }

        if (fetchedImages.length === 0) {
          setSearchError(`No images found for "${searchTerm}". Try a different theme.`);
          return;
        }

        const existingUrls = mode === 'append' ? new Set(images.map((img) => img.url)) : new Set<string>();
        const seenBatch = new Set<string>();
        const stamped: RefImage[] = [];

        for (const img of fetchedImages) {
          if (dislikedUrls[img.url]) continue;
          if (existingUrls.has(img.url) || seenBatch.has(img.url)) continue;
          seenBatch.add(img.url);
          stamped.push({ ...img, addedAt: Date.now() });
        }

        if (stamped.length === 0) {
          setSearchError(`No new images for "${searchTerm}" (all results were already in your session or hidden).`);
          return;
        }

        if (mode === 'replace') {
          setImages(stamped);
          setCurrentIndex(0);
          setDrawingsByFrame({});
          setFrameOffsets({});
          setExtremeIds({});
          setExtremesOnly(false);
        } else {
          setImages((prev) => {
            const startIdx = prev.length;
            setCurrentIndex(startIdx);
            return [...prev, ...stamped];
          });
        }

        setProvider(activeProvider);
        setTimeRemainingSec(intervalSec);
        setIsPlaying(true);
      } catch (err: any) {
        setSearchError(err.message || 'Failed to search images');
      } finally {
        setIsSearching(false);
      }
    },
    [googleApiKey, googleCx, intervalSec, safeSearch, gifMode, images, dislikedUrls, searchScope, goldenSites]
  );

  const handleSearch = useCallback(
    (searchTerm: string) => {
      if (detectInputKind(searchTerm) === 'video') {
        setVideoUrlInput(searchTerm);
        setVideoError(null);
        setShowVideoModal(true);
        return;
      }
      if (images.length > 0) {
        setPendingSearchTerm(searchTerm);
      } else {
        executeSearch(searchTerm, 'replace');
      }
    },
    [images.length, executeSearch]
  );

  const handleLoadLinksModal = async (mode: 'replace' | 'append', isRandom = false) => {
    const lines = linkInputText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    setShowLinkModal(false);
    if (lines.length === 1) {
      setQuery(lines[0]);
      await executeSearch(lines[0], mode, isRandom);
      return;
    }

    const orderedLines = isRandom ? shuffleArray(lines) : lines;
    for (let i = 0; i < orderedLines.length; i++) {
      await executeSearch(orderedLines[i], i === 0 ? mode : 'append', isRandom);
    }
  };

  const handleRandomSitePull = useCallback(
    (targetUrl?: string) => {
      const explicit = (targetUrl || query).trim();
      if (explicit && detectInputKind(explicit) !== 'video') {
        setQuery(explicit);
        executeSearch(explicit, 'replace', true);
        return;
      }

      if (searchScope.startsWith('site:')) {
        const domain = searchScope.slice(5);
        const url = `https://${domain}`;
        setQuery(url);
        executeSearch(url, 'replace', true);
        return;
      }

      // Pick randomly between Living Lines Library and Film-Grab (or any Golden List site)
      const directPracticeSites = ['https://livlily.blogspot.com/', 'https://film-grab.com/'];
      const picked = directPracticeSites[Math.floor(Math.random() * directPracticeSites.length)];
      setQuery(picked);
      executeSearch(picked, 'replace', true);
    },
    [query, searchScope, executeSearch]
  );

  const goToIndex = useCallback(
    (idx: number) => {
      if (images.length === 0) return;
      const clamped = (idx + images.length) % images.length;
      setCurrentIndex(clamped);
      setTimeRemainingSec(intervalSec);
    },
    [images.length, intervalSec]
  );

  const flipExtreme = useCallback(
    (dir: -1 | 1) => {
      if (extremeIndices.length === 0) return;
      if (dir === 1) {
        const nextExt = extremeIndices.find((i) => i > currentIndex);
        goToIndex(nextExt !== undefined ? nextExt : extremeIndices[0]);
      } else {
        const prevExt = [...extremeIndices].reverse().find((i) => i < currentIndex);
        goToIndex(prevExt !== undefined ? prevExt : extremeIndices[extremeIndices.length - 1]);
      }
    },
    [extremeIndices, currentIndex, goToIndex]
  );

  const stepFrame = useCallback(
    (dir: -1 | 1) => {
      if (extremesOnly && extremeIndices.length > 0) {
        flipExtreme(dir);
      } else {
        goToIndex(currentIndex + dir);
      }
    },
    [extremesOnly, extremeIndices.length, flipExtreme, goToIndex, currentIndex]
  );

  const toggleExtreme = useCallback((id: string) => {
    setExtremeIds((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      if (!next[id]) delete next[id];
      return next;
    });
  }, []);

  const handleNext = useCallback(() => stepFrame(1), [stepFrame]);
  const handlePrev = useCallback(() => stepFrame(-1), [stepFrame]);

  // Slideshow countdown
  useEffect(() => {
    if (!isPlaying || images.length === 0) return;
    const timer = setInterval(() => {
      setTimeRemainingSec((prev) => {
        if (prev <= 1) {
          setCurrentIndex((idx) => (idx + 1) % images.length);
          return intervalSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [isPlaying, images.length, intervalSec]);

  // High-speed motion study loop (8 / 12 / 24 fps × speed) — respects NLE IN/OUT cut range
  useEffect(() => {
    if (!motionFps || images.length <= 1) return;
    const minIdx = loopCut ? Math.max(0, Math.min(inIndex, images.length - 1)) : 0;
    const maxIdx = loopCut ? Math.max(minIdx, Math.min(outIndex, images.length - 1)) : images.length - 1;
    const effectiveMs = Math.max(16, Math.round(1000 / (motionFps * motionSpeed)));

    const timer = setInterval(() => {
      setCurrentIndex((idx) => {
        if (extremesOnly && extremeIndices.length > 0) {
          const inRangeExt = extremeIndices.filter((i) => i >= minIdx && i <= maxIdx);
          const pool = inRangeExt.length > 0 ? inRangeExt : extremeIndices;
          const nextExt = pool.find((i) => i > idx);
          return nextExt !== undefined ? nextExt : pool[0];
        }
        return idx >= maxIdx || idx < minIdx ? minIdx : idx + 1;
      });
    }, effectiveMs);
    return () => clearInterval(timer);
  }, [motionFps, motionSpeed, images.length, extremesOnly, extremeIndices, loopCut, inIndex, outIndex]);

  const isMotionStudyMode =
    images.length > 1 &&
    (images[0]?.source === 'video-frame' || images[0]?.source === 'gif-frame');

  const handleToggleTimelinePlay = useCallback(() => {
    if (motionFps) {
      setMotionFps(null);
    } else {
      setIsPlaying(false);
      setMotionFps(preferredMotionFps);
    }
  }, [motionFps, preferredMotionFps]);

  const handleIntervalChange = (sec: number) => {
    setIntervalSec(sec);
    setTimeRemainingSec(sec);
  };

  const currentElements = currentImage ? drawingsByFrame[currentImage.id] || [] : [];

  const handleAddElement = (el: DrawElement) => {
    if (!currentImage) return;
    setDrawingsByFrame((prev) => ({
      ...prev,
      [currentImage.id]: [...(prev[currentImage.id] || []), el],
    }));
  };

  const handleUndo = useCallback(() => {
    if (!currentImage) return;
    setDrawingsByFrame((prev) => {
      const list = prev[currentImage.id] || [];
      if (list.length === 0) return prev;
      return {
        ...prev,
        [currentImage.id]: list.slice(0, -1),
      };
    });
  }, [currentImage]);

  const handleClearDrawover = () => {
    if (!currentImage) return;
    setDrawingsByFrame((prev) => ({ ...prev, [currentImage.id]: [] }));
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (isMotionStudyMode) {
          handleToggleTimelinePlay();
        } else {
          setIsPlaying((p) => !p);
        }
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
      } else if (e.key.toLowerCase() === 'k') {
        if (currentImage) toggleExtreme(currentImage.id);
      } else if (e.key === '[') {
        e.preventDefault();
        flipExtreme(-1);
      } else if (e.key === ']') {
        e.preventDefault();
        flipExtreme(1);
      } else if (e.key.toLowerCase() === 'i') {
        setInIndex(Math.min(currentIndex, Math.max(0, outIndex)));
      } else if (e.key.toLowerCase() === 'o') {
        setOutIndex(Math.max(currentIndex, Math.min(Math.max(0, images.length - 1), inIndex)));
      } else if (e.key.toLowerCase() === 't') {
        setActiveTool('track');
      } else if (e.key.toLowerCase() === 'v') setActiveTool('pan');
      else if (e.key.toLowerCase() === 'b') setActiveTool('pen');
      else if (e.key.toLowerCase() === 'e') setActiveTool('eraser');
      else if (e.key.toLowerCase() === 'l') setActiveTool('line');
      else if (e.key.toLowerCase() === 'a') setActiveTool('arrow');
      else if (e.key.toLowerCase() === 'r') setActiveTool('rect');
      else if (e.key.toLowerCase() === 'c') setActiveTool('circle');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNext, handlePrev, handleUndo, currentImage, toggleExtreme, flipExtreme, isMotionStudyMode, handleToggleTimelinePlay, currentIndex, inIndex, outIndex, images.length]);

  const handleExportOriginal = async () => {
    if (!currentImage) return;
    try {
      setExportProgress('Downloading...');
      await downloadSingleImage(currentImage, currentIndex);
    } finally {
      setExportProgress(null);
    }
  };

  const handleExportComposite = async () => {
    if (!currentImage) return;
    try {
      setExportProgress('Rendering PNG...');
      await downloadCanvasComposite(
        stageRef.current,
        drawCanvasRef.current,
        currentImage,
        currentIndex,
        { bwMode, contrast, imageOpacity, drawOpacity }
      );
    } finally {
      setExportProgress(null);
    }
  };

  const handleExportAllZip = async () => {
    if (images.length === 0) return;
    try {
      setExportProgress(`Zipping 0/${images.length}`);
      await downloadAllAsZip(images, (done, total) => {
        setExportProgress(`Zipping ${done}/${total}`);
      });
    } finally {
      setExportProgress(null);
    }
  };

  const applySharedSession = useCallback((session: ShareableSession) => {
    setImages(session.images);
    setCurrentIndex(Math.min(Math.max(0, session.currentIndex || 0), Math.max(0, session.images.length - 1)));
    setIntervalSec(session.intervalSec || 60);
    setTimeRemainingSec(session.intervalSec || 60);
    setDrawingsByFrame(session.drawingsByFrame || {});
    setBwMode(Boolean(session.bwMode));
    setContrast(session.contrast || 100);
    if (session.grid) setGrid(session.grid);
    if (session.onion) setOnion(session.onion);
    if (session.query) setQuery(session.query);
    setIsPlaying(false);
    setProvider('shared');
  }, []);

  useEffect(() => {
    if (window.location.hash.startsWith('#s=')) {
      decodeSessionFromHash(window.location.hash).then((session) => {
        if (session && session.images.length > 0) {
          applySharedSession(session);
        }
      });
    }
  }, [applySharedSession]);

  const buildSessionPayload = (): ShareableSession => ({
    v: 1,
    query,
    images,
    currentIndex,
    intervalSec,
    drawingsByFrame,
    bwMode,
    contrast,
    grid,
    onion,
  });

  const handleCopyShareLink = async () => {
    if (images.length === 0) return;
    const hash = await encodeSessionToHash(buildSessionPayload());
    const shareUrl = `${window.location.origin}${window.location.pathname}${hash}`;
    window.history.replaceState(null, '', hash);
    await navigator.clipboard.writeText(shareUrl);
    setShareCopied(true);
    setTimeout(() => setShareCopied(false), 2000);
  };

  const handleExportSessionFile = () => {
    if (images.length === 0) return;
    exportSessionFile(buildSessionPayload());
  };

  const handleImportSessionFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed && parsed.v === 1 && Array.isArray(parsed.images)) {
        applySharedSession(parsed as ShareableSession);
      } else {
        setSearchError('Invalid RefStudio session file.');
      }
    } catch {
      setSearchError('Could not read session file.');
    }
  };

  const handleRemoveImage = (id: string) => {
    setImages((prev) => {
      const next = prev.filter((img) => img.id !== id);
      if (currentIndex >= next.length) {
        setCurrentIndex(Math.max(0, next.length - 1));
      }
      return next;
    });
  };

  const handleThumbsUp = () => {
    if (!currentImage) return;
    const url = currentImage.url;
    setLikedUrls((prev) => {
      const next = { ...prev, [url]: !prev[url] };
      if (!next[url]) delete next[url];
      return next;
    });
    setDislikedUrls((prev) => {
      if (!prev[url]) return prev;
      const next = { ...prev };
      delete next[url];
      return next;
    });
  };

  const handleThumbsDown = () => {
    if (!currentImage) return;
    const { id, url } = currentImage;
    setDislikedUrls((prev) => ({ ...prev, [url]: true }));
    setLikedUrls((prev) => {
      if (!prev[url]) return prev;
      const next = { ...prev };
      delete next[url];
      return next;
    });
    handleRemoveImage(id);
    setTimeRemainingSec(intervalSec);
  };

  const handleUnpackGif = async (replaceTimeline: boolean = true) => {
    if (!currentImage || gifExtractProgress) return;
    try {
      setIsPlaying(false);
      setMotionFps(null);
      setGifExtractProgress('Decoding GIF...');
      const result = await extractGifFrames(currentImage, (done, total) => {
        setGifExtractProgress(`Frame ${done}/${total}`);
      });
      if (result.frames.length > 0) {
        if (replaceTimeline) {
          setImages(result.frames);
          setCurrentIndex(0);
          setDrawingsByFrame({});
          setFrameOffsets({});
          setExtremeIds({});
          setExtremesOnly(false);
        } else {
          setImages((prev) => [
            ...prev.slice(0, currentIndex),
            ...result.frames,
            ...prev.slice(currentIndex + 1),
          ]);
        }
      }
    } catch (err: any) {
      setSearchError(err?.message || 'Failed to decode GIF frames');
    } finally {
      setGifExtractProgress(null);
    }
  };

  const applyVideoFrames = (frames: RefImage[], replaceTimeline: boolean) => {
    setIsPlaying(false);
    const playFps = videoFps === 24 ? 24 : videoFps === 12 ? 12 : 8;
    setPreferredMotionFps(playFps);
    setMotionFps(null);
    if (replaceTimeline) {
      setImages(frames);
      setCurrentIndex(0);
      setInIndex(0);
      setOutIndex(Math.max(0, frames.length - 1));
      setDrawingsByFrame({});
      setFrameOffsets({});
      setExtremeIds({});
      setExtremesOnly(false);
    } else {
      setImages((prev) => {
        const startIdx = prev.length;
        setCurrentIndex(startIdx);
        return [...prev, ...frames];
      });
    }
    setProvider('video');
    setShowVideoModal(false);
  };

  const handleLoadVideoUrl = async (replaceTimeline: boolean) => {
    const trimmed = videoUrlInput.trim();
    if (!trimmed || videoProgress) return;
    setVideoError(null);
    try {
      const isYoutube = /^https?:\/\/(www\.|m\.)?(youtube\.com\/|youtu\.be\/)/i.test(trimmed);
      let sourceVideoUrl = '';
      let pageUrl = trimmed;
      let title = 'Video Study';

      let sectionApplied = false;
      if (isYoutube) {
        const status = ytBridge.online ? ytBridge : await detectYtBridge();
        setYtBridge(status);
        if (!status.online) {
          throw new Error(
            'Local YouTube Bridge not detected. Click "Download refstudio_bridge.py" below and run `python refstudio_bridge.py` (or open RefStudio.exe) to download YouTube clips locally.'
          );
        }
        setVideoProgress('Downloading YouTube MP4 via local bridge...');
        const ytData = await downloadYoutubeViaBridge(status.baseUrl, {
          url: trimmed,
          start: ytStartInput.trim(),
          end: ytEndInput.trim(),
        });
        sourceVideoUrl = ytData.fileUrl;
        title = ytData.filename || 'YouTube Clip';
        sectionApplied = Boolean(ytData.sectionApplied);
      } else {
        setVideoProgress('Resolving video...');
        const resolved = await resolveVideoSource(trimmed);
        sourceVideoUrl = resolved.proxiedUrl;
        pageUrl = resolved.pageUrl;
        title = resolved.title;
      }

      setVideoProgress('Extracting frames...');
      const frames = await extractVideoFrames(sourceVideoUrl, title, pageUrl, {
        fps: videoFps,
        maxFrames: videoMaxFrames,
        startSec: sectionApplied ? undefined : parseTimestampToSeconds(ytStartInput),
        endSec: sectionApplied ? undefined : parseTimestampToSeconds(ytEndInput),
        onProgress: (done, total) => setVideoProgress(`Frame ${done}/${total}`),
      });
      if (frames.length === 0) throw new Error('No frames extracted from video.');
      applyVideoFrames(frames, replaceTimeline);
    } catch (err: any) {
      setVideoError(err?.message || 'Failed to extract video frames.');
    } finally {
      setVideoProgress(null);
    }
  };

  // NLE Cut & Motion Tracker handlers
  const clampedIn = images.length > 0 ? Math.max(0, Math.min(inIndex, images.length - 1)) : 0;
  const clampedOut =
    images.length > 0 ? Math.max(clampedIn, Math.min(outIndex, images.length - 1)) : 0;
  const cutFrames = images.slice(clampedIn, clampedOut + 1);

  const handleSetInAtPlayhead = () => {
    const nextIn = Math.min(currentIndex, clampedOut);
    setInIndex(nextIn);
  };

  const handleSetOutAtPlayhead = () => {
    const nextOut = Math.max(currentIndex, clampedIn);
    setOutIndex(nextOut);
  };

  const handleResetCut = () => {
    setInIndex(0);
    setOutIndex(Math.max(0, images.length - 1));
  };

  const handleSliceToCut = () => {
    if (cutFrames.length === 0) return;
    setMotionFps(null);
    setIsPlaying(false);
    setImages(cutFrames);
    setCurrentIndex(0);
    setInIndex(0);
    setOutIndex(Math.max(0, cutFrames.length - 1));
  };

  const handleAddTrack = () => {
    const idx = tracks.length;
    const newTrack: MotionTrack = {
      id: `trk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: `Point ${idx + 1}`,
      color: TRACK_COLORS[idx % TRACK_COLORS.length],
      points: {},
      visible: true,
    };
    setTracks((prev) => [...prev, newTrack]);
    setActiveTrackId(newTrack.id);
    setActiveTool('track');
  };

  const handlePlaceTrackPoint = (ptNorm: Point) => {
    if (!currentImage) return;
    if (!activeTrackId || !tracks.some((t) => t.id === activeTrackId)) {
      const newTrack: MotionTrack = {
        id: `trk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: `Point ${tracks.length + 1}`,
        color: TRACK_COLORS[tracks.length % TRACK_COLORS.length],
        points: { [currentImage.id]: ptNorm },
        visible: true,
      };
      setTracks((prev) => [...prev, newTrack]);
      setActiveTrackId(newTrack.id);
      return;
    }

    setTracks((prev) =>
      prev.map((t) =>
        t.id === activeTrackId
          ? { ...t, points: { ...t.points, [currentImage.id]: ptNorm } }
          : t
      )
    );
  };

  const handleAutoTrackForward = async () => {
    if (!currentImage || !activeTrackId || trackProgress) return;
    const active = tracks.find((t) => t.id === activeTrackId);
    const startPt = active?.points[currentImage.id];
    if (!active || !startPt) {
      setSearchError('Click a point on the current frame first before running Auto-Track.');
      return;
    }

    try {
      setIsPlaying(false);
      setMotionFps(null);
      setTrackProgress('Tracking...');
      const endTarget = Math.max(currentIndex, clampedOut);
      const trackedPts = await autoTrackPointForward(
        images,
        currentIndex,
        endTarget,
        startPt,
        (done, total) => setTrackProgress(`Track ${done}/${total}`)
      );
      setTracks((prev) =>
        prev.map((t) =>
          t.id === activeTrackId ? { ...t, points: { ...t.points, ...trackedPts } } : t
        )
      );
    } catch (err: any) {
      setSearchError(err?.message || 'Auto-tracking failed.');
    } finally {
      setTrackProgress(null);
    }
  };

  const handleBakeTrackToDrawover = () => {
    if (!activeTrackId || !stageRef.current) return;
    const active = tracks.find((t) => t.id === activeTrackId);
    if (!active) return;

    const w = stageRef.current.clientWidth || 960;
    const h = stageRef.current.clientHeight || 540;
    const baked = bakeTrackToDrawElements(active, cutFrames, w, h, true);
    if (baked.length === 0) return;

    // Bake into every frame in the cut (or current frame) so the arc is part of the drawing layer
    setDrawingsByFrame((prev) => {
      const next = { ...prev };
      for (const f of cutFrames) {
        next[f.id] = [...(next[f.id] || []), ...baked];
      }
      return next;
    });
  };

  const handleExportAnimatedGif = async () => {
    if (cutFrames.length === 0 || clipExportProgress) return;
    try {
      setClipExportProgress('Preparing GIF...');
      await exportClipAsGif({
        frames: cutFrames,
        drawingsByFrame,
        tracks,
        stageWidth: stageRef.current?.clientWidth || 960,
        stageHeight: stageRef.current?.clientHeight || 540,
        fps: clipExportFps,
        width: 480,
        burnFrameNumbers: true,
        includeOverlays: true,
        bwMode,
        onProgress: (label) => setClipExportProgress(label),
      });
    } catch (err: any) {
      setSearchError(err?.message || 'GIF export failed.');
    } finally {
      setClipExportProgress(null);
    }
  };

  const handleExportVideoCut = async () => {
    if (cutFrames.length === 0 || clipExportProgress) return;
    try {
      setClipExportProgress('Recording video cut...');
      await exportClipAsVideo({
        frames: cutFrames,
        drawingsByFrame,
        tracks,
        stageWidth: stageRef.current?.clientWidth || 960,
        stageHeight: stageRef.current?.clientHeight || 540,
        fps: clipExportFps,
        burnFrameNumbers: true,
        includeOverlays: true,
        bwMode,
        onProgress: (label) => setClipExportProgress(label),
      });
    } catch (err: any) {
      setSearchError(err?.message || 'Video cut export failed.');
    } finally {
      setClipExportProgress(null);
    }
  };

  const handleExportContactSheet = async () => {
    if (cutFrames.length === 0 || clipExportProgress) return;
    try {
      setClipExportProgress('Building contact sheet...');
      await exportContactSheetPng(cutFrames, (label) => setClipExportProgress(label));
    } catch (err: any) {
      setSearchError(err?.message || 'Contact sheet export failed.');
    } finally {
      setClipExportProgress(null);
    }
  };

  const handleLoadVideoFile = async (file: File, replaceTimeline: boolean) => {
    if (videoProgress) return;
    setVideoError(null);
    const objectUrl = URL.createObjectURL(file);
    try {
      setVideoProgress('Extracting frames...');
      const frames = await extractVideoFrames(objectUrl, file.name, undefined, {
        fps: videoFps,
        maxFrames: videoMaxFrames,
        onProgress: (done, total) => setVideoProgress(`Frame ${done}/${total}`),
      });
      if (frames.length === 0) throw new Error('No frames extracted from video.');
      applyVideoFrames(frames, replaceTimeline);
    } catch (err: any) {
      setVideoError(err?.message || 'Failed to extract frames from local video.');
    } finally {
      URL.revokeObjectURL(objectUrl);
      setVideoProgress(null);
    }
  };

  const handleStartScreenRecord = async () => {
    if (videoProgress || isRecordingScreen) return;
    setVideoError(null);
    try {
      const handle = await startScreenCapture();
      screenRecorderRef.current = handle;
      setIsRecordingScreen(true);

      const blob = await handle.promise;
      setIsRecordingScreen(false);
      screenRecorderRef.current = null;

      if (blob.size === 0) {
        setVideoError('No video data was recorded.');
        return;
      }

      const objectUrl = URL.createObjectURL(blob);
      try {
        setVideoProgress('Extracting captured frames...');
        const frames = await extractVideoFrames(
          objectUrl,
          'Tab Capture',
          videoUrlInput.trim() || undefined,
          {
            fps: videoFps,
            maxFrames: videoMaxFrames,
            onProgress: (done, total) => setVideoProgress(`Frame ${done}/${total}`),
          }
        );
        if (frames.length === 0) throw new Error('No frames captured.');
        applyVideoFrames(frames, true);
      } finally {
        URL.revokeObjectURL(objectUrl);
        setVideoProgress(null);
      }
    } catch (err: any) {
      setIsRecordingScreen(false);
      screenRecorderRef.current = null;
      setVideoProgress(null);
      if (err?.name !== 'AbortError' && err?.name !== 'NotAllowedError') {
        setVideoError(err?.message || 'Screen capture failed.');
      }
    }
  };

  const handleStopScreenRecord = () => {
    screenRecorderRef.current?.stop();
  };

  return (
    <div className="app-shell">
      <TopBar
        query={query}
        onQueryChange={setQuery}
        onSearch={handleSearch}
        isSearching={isSearching}
        provider={provider}
        totalImages={images.length}
        currentIndex={currentIndex}
        isPlaying={isPlaying}
        onTogglePlay={() => setIsPlaying((p) => !p)}
        onPrev={handlePrev}
        onNext={handleNext}
        intervalSec={intervalSec}
        onIntervalChange={handleIntervalChange}
        timeRemainingSec={timeRemainingSec}
        showArchive={showArchive}
        onToggleArchive={() => setShowArchive((s) => !s)}
        onExportOriginal={handleExportOriginal}
        onExportComposite={handleExportComposite}
        onExportAllZip={handleExportAllZip}
        onCopyShareLink={handleCopyShareLink}
        shareCopied={shareCopied}
        onExportSessionFile={handleExportSessionFile}
        onImportSessionFile={handleImportSessionFile}
        exportProgress={exportProgress}
        googleApiKey={googleApiKey}
        googleCx={googleCx}
        onSaveGoogleCreds={(k, cx) => {
          setGoogleApiKey(k);
          setGoogleCx(cx);
        }}
        safeSearch={safeSearch}
        onToggleSafeSearch={() => setSafeSearch((s) => !s)}
        gifMode={gifMode}
        onGifModeChange={setGifMode}
        onOpenVideoModal={() => {
          setVideoError(null);
          setShowVideoModal(true);
        }}
        onOpenLinkModal={() => setShowLinkModal(true)}
        onRandomPull={() => handleRandomSitePull()}
        goldenSites={goldenSites}
        searchScope={searchScope}
        onSearchScopeChange={setSearchScope}
        onOpenGoldenList={() => setShowGoldenModal(true)}
        showInspector={showInspector}
        onToggleInspector={() => setShowInspector((s) => !s)}
      />

      {searchError && (
        <div className="error-banner">
          <span>{searchError}</span>
          <button onClick={() => setSearchError(null)}>Dismiss</button>
        </div>
      )}

      <div className="workspace-body">
        <ToolSidebar
          activeTool={activeTool}
          onSelectTool={setActiveTool}
          color={color}
          onColorChange={setColor}
          brushSize={brushSize}
          onBrushSizeChange={setBrushSize}
          canUndo={currentElements.length > 0}
          onUndo={handleUndo}
          onClearDrawover={handleClearDrawover}
        />

        <main className="stage-container">
          <CanvasStage
            currentImage={currentImage}
            prevImage={prevImage}
            nextImage={nextImage}
            activeTool={activeTool}
            color={color}
            brushSize={brushSize}
            elements={currentElements}
            onAddElement={handleAddElement}
            imageOpacity={imageOpacity}
            drawOpacity={drawOpacity}
            bwMode={bwMode}
            contrast={contrast}
            grid={grid}
            onion={onion}
            transform={transform}
            onTransformChange={setTransform}
            moveTarget={moveTarget}
            onMoveTargetChange={setMoveTarget}
            mainOffset={currentImage ? frameOffsets[currentImage.id] || { x: 0, y: 0 } : { x: 0, y: 0 }}
            prevOffset={prevImage ? frameOffsets[prevImage.id] || { x: 0, y: 0 } : { x: 0, y: 0 }}
            nextOffset={nextImage ? frameOffsets[nextImage.id] || { x: 0, y: 0 } : { x: 0, y: 0 }}
            onMainOffsetChange={(pt) => {
              if (!currentImage) return;
              setFrameOffsets((prev) => ({ ...prev, [currentImage.id]: pt }));
            }}
            crop={crop}
            onCropChange={setCrop}
            stageRef={stageRef}
            drawCanvasRef={drawCanvasRef}
            onQuickTheme={(t) => {
              setQuery(t);
              handleSearch(t);
            }}
            onRandomSitePull={(siteUrl) => handleRandomSitePull(siteUrl)}
            onUnpackGif={handleUnpackGif}
            gifExtractProgress={gifExtractProgress}
            isLiked={Boolean(currentImage && likedUrls[currentImage.url])}
            onThumbsUp={handleThumbsUp}
            onThumbsDown={handleThumbsDown}
            allFrames={images}
            tracks={tracks}
            activeTrackId={activeTrackId}
            trackVelocityColor={trackVelocityColor}
            onPlaceTrackPoint={handlePlaceTrackPoint}
          />

          <ArchiveDrawer
            isOpen={showArchive}
            onClose={() => setShowArchive(false)}
            images={images}
            currentIndex={currentIndex}
            onSelectIndex={(idx) => {
              goToIndex(idx);
              setShowArchive(false);
            }}
            onDownloadOne={downloadSingleImage}
            onRemoveOne={handleRemoveImage}
            onDownloadAll={handleExportAllZip}
          />
        </main>

        {showInspector && (
          <RightInspector
            imageOpacity={imageOpacity}
            onImageOpacityChange={setImageOpacity}
            drawOpacity={drawOpacity}
            onDrawOpacityChange={setDrawOpacity}
            bwMode={bwMode}
            onToggleBw={() => setBwMode((b) => !b)}
            contrast={contrast}
            onContrastChange={setContrast}
            grid={grid}
            onGridChange={setGrid}
            onion={onion}
            onOnionChange={setOnion}
            transform={transform}
            onTransformChange={setTransform}
            moveTarget={moveTarget}
            onMoveTargetChange={setMoveTarget}
            onResetTransform={() => {
              setTransform(DEFAULT_TRANSFORM);
              setFrameOffsets({});
            }}
            crop={crop}
            onCropChange={setCrop}
            onResetCrop={() => setCrop(DEFAULT_CROP)}
            tracks={tracks}
            activeTrackId={activeTrackId}
            onSelectTrack={(id) => {
              setActiveTrackId(id);
              setActiveTool('track');
            }}
            onAddTrack={handleAddTrack}
            onDeleteTrack={(id) => {
              setTracks((prev) => prev.filter((t) => t.id !== id));
              if (activeTrackId === id) setActiveTrackId(null);
            }}
            onToggleTrackVisible={(id) =>
              setTracks((prev) =>
                prev.map((t) => (t.id === id ? { ...t, visible: !t.visible } : t))
              )
            }
            trackVelocityColor={trackVelocityColor}
            onToggleTrackVelocityColor={() => setTrackVelocityColor((v) => !v)}
            onAutoTrackForward={handleAutoTrackForward}
            onBakeTrackToDrawover={handleBakeTrackToDrawover}
            trackProgress={trackProgress}
            canAutoTrack={Boolean(
              currentImage &&
                activeTrackId &&
                tracks.find((t) => t.id === activeTrackId)?.points[currentImage.id] &&
                currentIndex < clampedOut
            )}
            hasFrames={cutFrames.length > 0}
            cutFrameCount={cutFrames.length}
            clipExportFps={clipExportFps}
            onClipExportFpsChange={setClipExportFps}
            clipExportProgress={clipExportProgress}
            onExportAnimatedGif={handleExportAnimatedGif}
            onExportVideoCut={handleExportVideoCut}
            onExportContactSheet={handleExportContactSheet}
          />
        )}
      </div>

      <TimelineBar
        images={images}
        currentIndex={currentIndex}
        onSelectIndex={(idx) => {
          setMotionFps(null);
          goToIndex(idx);
        }}
        drawingsByFrame={drawingsByFrame}
        tracks={tracks}
        motionFps={motionFps}
        preferredMotionFps={preferredMotionFps}
        motionSpeed={motionSpeed}
        onMotionFpsChange={(fps) => {
          if (fps) setIsPlaying(false);
          setMotionFps(fps);
        }}
        onPreferredMotionFpsChange={setPreferredMotionFps}
        onMotionSpeedChange={setMotionSpeed}
        onToggleTimelinePlay={handleToggleTimelinePlay}
        onUnpackGif={handleUnpackGif}
        gifExtractProgress={gifExtractProgress}
        extremeIds={extremeIds}
        onToggleExtreme={toggleExtreme}
        extremesOnly={extremesOnly}
        onToggleExtremesOnly={() => setExtremesOnly((e) => !e)}
        onFlipExtreme={flipExtreme}
        onStepFrame={stepFrame}
        inIndex={clampedIn}
        outIndex={clampedOut}
        loopCut={loopCut}
        onSetInAtPlayhead={handleSetInAtPlayhead}
        onSetOutAtPlayhead={handleSetOutAtPlayhead}
        onResetCut={handleResetCut}
        onToggleLoopCut={() => setLoopCut((l) => !l)}
        onSliceToCut={handleSliceToCut}
      />

      {showLinkModal && (
        <div className="modal-backdrop" onClick={() => setShowLinkModal(false)}>
          <div className="modal-card" style={{ width: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Load Pinterest Board or Web Links</h3>
            </div>
            <p className="modal-desc">
              Paste a <strong>public Pinterest board URL</strong> (or{' '}
              <code>username/board-name</code>), any <strong>webpage link</strong> to pull its
              images, or <strong>one or more direct image/GIF URLs</strong> (one per line).
            </p>

            <label className="field-label">
              Board URL, Webpage Link, or Image/GIF URLs (one per line)
              <textarea
                rows={4}
                value={linkInputText}
                onChange={(e) => setLinkInputText(e.target.value)}
                placeholder={
                  'https://www.pinterest.com/username/board-name/\nor: username/board-name\nor: https://example.com/pose-1.jpg'
                }
                className="modal-input"
                style={{ resize: 'vertical', fontFamily: 'inherit' }}
              />
            </label>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className="mini-label">Practice sites &amp; boards:</span>
              <button
                type="button"
                className="pill"
                onClick={() => setLinkInputText('https://livlily.blogspot.com/')}
              >
                Living Lines (livlily.blogspot.com)
              </button>
              <button
                type="button"
                className="pill"
                onClick={() => setLinkInputText('https://film-grab.com/')}
              >
                Film-Grab (film-grab.com)
              </button>
              <button
                type="button"
                className="pill"
                onClick={() => setLinkInputText('https://www.pinterest.com/pinterest/official-news/')}
              >
                Sample Pinterest Board
              </button>
            </div>

            <div className="modal-actions">
              <button className="btn btn-ghost" onClick={() => setShowLinkModal(false)}>
                Cancel
              </button>
              <button
                className="btn btn-accent"
                disabled={!linkInputText.trim() || isSearching}
                onClick={() => handleLoadLinksModal('replace', true)}
                title="Pull a random shuffled selection from this site or board"
              >
                🎲 Pull Random
              </button>
              {images.length > 0 && (
                <button
                  className="btn btn-ghost"
                  disabled={!linkInputText.trim() || isSearching}
                  onClick={() => handleLoadLinksModal('append', false)}
                >
                  Append
                </button>
              )}
              <button
                className="btn btn-primary"
                disabled={!linkInputText.trim() || isSearching}
                onClick={() => handleLoadLinksModal('replace', false)}
              >
                {images.length > 0 ? 'Replace Session' : 'Load All'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showVideoModal && (
        <div className="modal-backdrop" onClick={() => !videoProgress && setShowVideoModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Video Motion Study</h3>
              <span
                className="pill"
                style={{
                  borderColor: ytBridge.online ? 'rgba(34, 197, 94, 0.5)' : 'rgba(239, 68, 68, 0.45)',
                  color: ytBridge.online ? '#4ade80' : '#fca5a5',
                }}
              >
                {ytBridge.online ? 'Local YouTube Bridge: Connected' : 'YouTube Bridge: Offline'}
              </span>
            </div>
            <p className="modal-desc">
              Paste a <strong>YouTube / Shorts URL</strong> to download locally via{' '}
              <code>refstudio_bridge.py</code> (or <code>RefStudio.exe</code>), a direct{' '}
              <code>.mp4</code>/<code>.webm</code> URL, or choose a local video file.
            </p>
            {!ytBridge.online && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  background: 'var(--bg-root)',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: '6px 10px',
                }}
              >
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Run <code>python refstudio_bridge.py</code> to enable YouTube downloads on the web:
                </span>
                <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="pill active"
                    onClick={downloadRefStudioBridgeScript}
                  >
                    ⬇ Download Bridge
                  </button>
                  <button
                    type="button"
                    className="pill"
                    onClick={() => detectYtBridge().then(setYtBridge)}
                  >
                    Recheck
                  </button>
                </div>
              </div>
            )}
            <label className="field-label">
              YouTube or Video URL
              <input
                type="url"
                value={videoUrlInput}
                onChange={(e) => setVideoUrlInput(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=... or https://example.com/clip.mp4"
                className="modal-input"
              />
            </label>

            <div className="btn-grid-2">
              <label className="field-label">
                Optional Start (YouTube)
                <input
                  type="text"
                  value={ytStartInput}
                  onChange={(e) => setYtStartInput(e.target.value)}
                  placeholder="00:00"
                  className="modal-input"
                />
              </label>
              <label className="field-label">
                Optional End (YouTube)
                <input
                  type="text"
                  value={ytEndInput}
                  onChange={(e) => setYtEndInput(e.target.value)}
                  placeholder="00:15"
                  className="modal-input"
                />
              </label>
            </div>

            <div className="btn-grid-2">
              <label className="field-label">
                Sample Rate
                <select
                  className="modal-input"
                  value={videoFps}
                  onChange={(e) => setVideoFps(Number(e.target.value))}
                >
                  <option value={4}>4 fps (sparse)</option>
                  <option value={8}>8 fps (animation study)</option>
                  <option value={12}>12 fps (on twos)</option>
                  <option value={24}>24 fps (smooth)</option>
                </select>
              </label>

              <label className="field-label">
                Max Frames
                <select
                  className="modal-input"
                  value={videoMaxFrames}
                  onChange={(e) => setVideoMaxFrames(Number(e.target.value))}
                >
                  <option value={60}>60 frames</option>
                  <option value={150}>150 frames</option>
                  <option value={300}>300 frames</option>
                </select>
              </label>
            </div>

            <label className="btn btn-ghost btn-sm" style={{ justifyContent: 'center' }}>
              <span>Or Choose Local Video File (.mp4 / .webm / .mov)</span>
              <input
                type="file"
                accept="video/*"
                style={{ display: 'none' }}
                disabled={Boolean(videoProgress) || isRecordingScreen}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleLoadVideoFile(file, true);
                  e.target.value = '';
                }}
              />
            </label>

            {isRecordingScreen ? (
              <button
                type="button"
                className="btn btn-nsfw btn-sm"
                style={{ justifyContent: 'center' }}
                onClick={handleStopScreenRecord}
              >
                Recording Tab/Screen... Click to Stop &amp; Unpack Frames
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-accent btn-sm"
                style={{ justifyContent: 'center' }}
                disabled={Boolean(videoProgress)}
                onClick={handleStartScreenRecord}
              >
                Record Browser Tab / Screen (for YouTube Shorts, etc.)
              </button>
            )}

            {videoError && <div className="modal-error">{videoError}</div>}

            <div className="modal-actions">
              <button
                className="btn btn-ghost"
                disabled={Boolean(videoProgress)}
                onClick={() => setShowVideoModal(false)}
              >
                Cancel
              </button>
              {images.length > 0 && (
                <button
                  className="btn btn-ghost"
                  disabled={!videoUrlInput.trim() || Boolean(videoProgress)}
                  onClick={() => handleLoadVideoUrl(false)}
                >
                  Append
                </button>
              )}
              <button
                className="btn btn-primary"
                disabled={!videoUrlInput.trim() || Boolean(videoProgress)}
                onClick={() => handleLoadVideoUrl(true)}
              >
                {videoProgress || 'Make Main Timeline'}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingSearchTerm && (
        <div className="modal-backdrop" onClick={() => setPendingSearchTerm(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>New Search: &ldquo;{pendingSearchTerm}&rdquo;</h3>
            </div>
            <p className="modal-desc">
              You currently have <strong>{images.length}</strong> image{images.length === 1 ? '' : 's'} in
              your session. Would you like to replace them or append the new search results?
            </p>
            <div className="modal-actions">
              <button className="btn btn-ghost" onClick={() => setPendingSearchTerm(null)}>
                Cancel
              </button>
              <button
                className="btn btn-ghost"
                onClick={() => {
                  const term = pendingSearchTerm;
                  setPendingSearchTerm(null);
                  executeSearch(term, 'append');
                }}
              >
                Append to Session
              </button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  const term = pendingSearchTerm;
                  setPendingSearchTerm(null);
                  executeSearch(term, 'replace');
                }}
              >
                Replace Session
              </button>
            </div>
          </div>
        </div>
      )}
      <GoldenListModal
        isOpen={showGoldenModal}
        onClose={() => setShowGoldenModal(false)}
        sites={goldenSites}
        onSaveSites={setGoldenSites}
        activeScope={searchScope}
        onSelectScope={setSearchScope}
        onRandomPullFromSite={(siteUrl) => handleRandomSitePull(siteUrl)}
      />
    </div>
  );
}

export default App;
