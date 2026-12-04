import React from 'react';
import {
  Film,
  ChevronLeft,
  ChevronRight,
  Play,
  Pause,
  Star,
  SkipBack,
  SkipForward,
  Scissors,
  Repeat,
} from 'lucide-react';
import { DrawElement, MotionTrack, RefImage } from '../types';
import { getProxiedUrl } from '../utils/exportUtils';

interface TimelineBarProps {
  images: RefImage[];
  currentIndex: number;
  onSelectIndex: (idx: number) => void;
  drawingsByFrame: Record<string, DrawElement[]>;
  tracks: MotionTrack[];
  motionFps: number | null;
  preferredMotionFps: number;
  motionSpeed: number;
  onMotionFpsChange: (fps: number | null) => void;
  onPreferredMotionFpsChange: (fps: number) => void;
  onMotionSpeedChange: (speed: number) => void;
  onToggleTimelinePlay: () => void;
  onUnpackGif: (replaceTimeline: boolean) => void;
  gifExtractProgress: string | null;
  extremeIds: Record<string, boolean>;
  onToggleExtreme: (id: string) => void;
  extremesOnly: boolean;
  onToggleExtremesOnly: () => void;
  onFlipExtreme: (dir: -1 | 1) => void;
  onStepFrame: (dir: -1 | 1) => void;
  // NLE Cut Range (FrameLab Studio merge)
  inIndex: number;
  outIndex: number;
  loopCut: boolean;
  onSetInAtPlayhead: () => void;
  onSetOutAtPlayhead: () => void;
  onResetCut: () => void;
  onToggleLoopCut: () => void;
  onSliceToCut: () => void;
}

const FPS_OPTIONS = [8, 12, 24];

export const TimelineBar: React.FC<TimelineBarProps> = ({
  images,
  currentIndex,
  onSelectIndex,
  drawingsByFrame,
  tracks,
  motionFps,
  preferredMotionFps,
  motionSpeed,
  onMotionFpsChange,
  onPreferredMotionFpsChange,
  onMotionSpeedChange,
  onToggleTimelinePlay,
  onUnpackGif,
  gifExtractProgress,
  extremeIds,
  onToggleExtreme,
  extremesOnly,
  onToggleExtremesOnly,
  onFlipExtreme,
  onStepFrame,
  inIndex,
  outIndex,
  loopCut,
  onSetInAtPlayhead,
  onSetOutAtPlayhead,
  onResetCut,
  onToggleLoopCut,
  onSliceToCut,
}) => {
  const currentImage = images[currentIndex];
  const isAnimatedGif =
    currentImage &&
    (/\.gif(\?|#|$)/i.test(currentImage.url) || currentImage.source === 'bing-gif') &&
    currentImage.source !== 'gif-frame';

  const extremeCount = images.filter((img) => extremeIds[img.id]).length;
  const isCurrentExtreme = currentImage ? Boolean(extremeIds[currentImage.id]) : false;
  const hasCustomCut = images.length > 1 && (inIndex > 0 || outIndex < images.length - 1);
  const cutCount = images.length > 0 ? Math.max(1, outIndex - inIndex + 1) : 0;

  return (
    <footer className="timeline-bar">
      <div className="timeline-meta">
        <Film size={14} />
        <span>NLE &amp; Motion Study</span>

        {images.length > 0 && (
          <div className="timeline-step-controls">
            <button
              className={`btn btn-sm ${motionFps ? 'btn-accent' : 'btn-primary'}`}
              style={{ padding: '3px 9px', gap: 4 }}
              onClick={onToggleTimelinePlay}
              title="Play / Pause NLE Timeline (Space in Video/GIF mode)"
            >
              {motionFps ? <Pause size={11} /> : <Play size={11} />}
              <span>{motionFps ? 'Pause' : 'Play'}</span>
            </button>

            <button
              className="mini-btn"
              onClick={() => onStepFrame(-1)}
              title="Previous Frame (Left Arrow)"
            >
              <ChevronLeft size={13} />
            </button>
            <button
              className="mini-btn"
              onClick={() => onStepFrame(1)}
              title="Next Frame (Right Arrow)"
            >
              <ChevronRight size={13} />
            </button>

            <select
              className="search-filter-select"
              style={{ padding: '2px 5px', fontSize: 11 }}
              value={preferredMotionFps}
              onChange={(e) => {
                const nextFps = Number(e.target.value);
                onPreferredMotionFpsChange(nextFps);
                if (motionFps) onMotionFpsChange(nextFps);
              }}
              title="Playback FPS"
            >
              {FPS_OPTIONS.map((fps) => (
                <option key={fps} value={fps}>
                  {fps} fps
                </option>
              ))}
            </select>

            <select
              className="search-filter-select"
              style={{ padding: '2px 5px', fontSize: 11 }}
              value={motionSpeed}
              onChange={(e) => onMotionSpeedChange(Number(e.target.value))}
              title="Playback Speed"
            >
              <option value={0.25}>0.25x</option>
              <option value={0.5}>0.5x</option>
              <option value={1}>1.0x</option>
              <option value={1.5}>1.5x</option>
            </select>

            <span className="tl-sep" />

            {/* NLE IN / OUT Trim Controls */}
            <button
              className="pill"
              style={{ borderColor: 'rgba(56, 189, 248, 0.5)', color: '#7dd3fc' }}
              onClick={onSetInAtPlayhead}
              title="Set Clip IN point at playhead (I)"
            >
              [ In F{inIndex + 1}
            </button>
            <button
              className="pill"
              style={{ borderColor: 'rgba(245, 158, 11, 0.5)', color: '#fcd34d' }}
              onClick={onSetOutAtPlayhead}
              title="Set Clip OUT point at playhead (O)"
            >
              Out F{outIndex + 1} ]
            </button>
            <button
              className={`pill ${loopCut ? 'active' : ''}`}
              onClick={onToggleLoopCut}
              title="Loop playback strictly between IN and OUT"
            >
              <Repeat size={9} style={{ marginRight: 3 }} />
              Cut ({cutCount}f)
            </button>
            {hasCustomCut && (
              <>
                <button
                  className="pill"
                  onClick={onSliceToCut}
                  title="Trim timeline permanently to IN–OUT range"
                >
                  <Scissors size={9} style={{ marginRight: 3 }} />
                  Slice
                </button>
                <button className="pill" onClick={onResetCut} title="Reset IN/OUT range">
                  Reset
                </button>
              </>
            )}

            <span className="tl-sep" />

            {/* Extreme Keyframes */}
            <button
              className={`pill ${isCurrentExtreme ? 'extreme-active' : ''}`}
              onClick={() => currentImage && onToggleExtreme(currentImage.id)}
              title="Mark/Unmark current frame as Extreme Keyframe (K)"
            >
              <Star size={10} fill={isCurrentExtreme ? 'currentColor' : 'none'} style={{ marginRight: 3 }} />
              Extreme
            </button>

            <button
              className="mini-btn"
              onClick={() => onFlipExtreme(-1)}
              disabled={extremeCount === 0}
              title="Flip to Previous Extreme ([)"
            >
              <SkipBack size={12} />
            </button>
            <button
              className="mini-btn"
              onClick={() => onFlipExtreme(1)}
              disabled={extremeCount === 0}
              title="Flip to Next Extreme (])"
            >
              <SkipForward size={12} />
            </button>

            <button
              className={`pill ${extremesOnly ? 'extreme-active' : ''}`}
              onClick={onToggleExtremesOnly}
              disabled={extremeCount === 0}
              title="Skip non-extreme frames during stepping, onion skinning, and loop playback"
            >
              Extremes ({extremeCount})
            </button>

            {isAnimatedGif && (
              <button
                className="pill active"
                onClick={() => onUnpackGif(true)}
                disabled={Boolean(gifExtractProgress)}
                title="Replace timeline with this GIF's individual frames"
              >
                {gifExtractProgress || 'Make Main Timeline'}
              </button>
            )}
          </div>
        )}

        <span className="frame-counter">
          {images.length > 0 ? `F${currentIndex + 1} / ${images.length}` : '0 frames'}
        </span>
      </div>

      {images.length > 0 && (
        <div className="timeline-track-wrap">
          <input
            type="range"
            min={0}
            max={Math.max(0, images.length - 1)}
            step={1}
            value={currentIndex}
            onChange={(e) => onSelectIndex(Number(e.target.value))}
            className="timeline-scrubber"
            title="Scrub between keyframes"
          />

          <div className="keyframe-strip">
            {images.map((img, idx) => {
              const hasDraw = (drawingsByFrame[img.id]?.length || 0) > 0;
              const hasTrack = tracks.some((t) => t.visible && Boolean(t.points[img.id]));
              const isExtreme = Boolean(extremeIds[img.id]);
              const outsideCut = idx < inIndex || idx > outIndex;
              const isDimmed = (extremesOnly && !isExtreme) || outsideCut;

              return (
                <button
                  key={img.id}
                  className={`keyframe-node ${idx === currentIndex ? 'active' : ''} ${
                    isExtreme ? 'extreme' : ''
                  } ${isDimmed ? 'dimmed' : ''} ${idx === inIndex && hasCustomCut ? 'cut-in' : ''} ${
                    idx === outIndex && hasCustomCut ? 'cut-out' : ''
                  }`}
                  onClick={(e) => {
                    if (e.shiftKey) {
                      onToggleExtreme(img.id);
                    } else {
                      onSelectIndex(idx);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onToggleExtreme(img.id);
                  }}
                  title={`Keyframe ${idx + 1}${isExtreme ? ' (Extreme)' : ''} — Right-click or Shift+Click to toggle Extreme`}
                >
                  <img src={getProxiedUrl(img.thumbnail)} alt={`F${idx + 1}`} loading="lazy" />
                  <span className="kf-label">F{idx + 1}</span>
                  {isExtreme && <span className="kf-extreme-star" title="Extreme Keyframe">★</span>}
                  {hasDraw && <span className="kf-drawn-dot" title="Has drawover" />}
                  {hasTrack && <span className="kf-track-dot" title="Has tracked motion point" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </footer>
  );
};
