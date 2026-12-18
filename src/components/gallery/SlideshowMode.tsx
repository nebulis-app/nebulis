import {
  useCallback, useEffect, useReducer, useRef, useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Heart, X, ChevronLeft, ChevronRight, Play, Pause, Maximize, Minimize, Volume2, VolumeX, Sparkles,
} from 'lucide-react';
import type { LibraryImage } from '../../lib/api/library';
import { formatNumber } from '../../lib/formatLocale';
import { fisherYates, preload, slideImageUrl, ZOOM_SLIDE_MAX_DIMENSION } from './galleryUtils';
import { slotReducer, type SlotState } from './galleryReducer';
import { SlideLayer } from './SlideLayer';
import { clearSlideFocusCache, loadSlideFocus } from './slideFocus';
import { motionForSlot, slideDurationMs, type SlideMotion } from './slideStyle';
import type { SlideshowStyle } from '../../types';
import { BodyScrollLock } from '../ui/BodyScrollLock';
import { Tip } from '../ui/Tip';

interface SlideshowModeProps {
  initialImages: LibraryImage[];
  favoritesOnly: boolean;
  /** Initial "processed only" state, from the settings default. Independent
   *  of favoritesOnly and combinable with it, same as on the Gallery page. */
  processedOnly: boolean;
  showInfo: boolean;
  rotateCCW: boolean;
  slideshowStyle: SlideshowStyle;
  onExit: () => void;
  /** Omit for a set with no favorites of its own (an album): the favorite and filter controls are left out. */
  onToggleFavorite?: (img: LibraryImage) => void;
  /** Show the pictures in the order given instead of shuffled. */
  inOrder?: boolean;
}

export function SlideshowMode({
  initialImages,
  favoritesOnly,
  processedOnly,
  showInfo,
  rotateCCW,
  slideshowStyle,
  onExit,
  onToggleFavorite,
  inOrder = false,
}: SlideshowModeProps) {
  const { t } = useTranslation('library');
  // Snapshot on mount, immune to parent re-renders caused by optimistic updates.
  // We manage isFavorite locally via PATCH_FAV dispatches.
  const [images] = useState(initialImages);
  const [favOnly, setFavOnly] = useState(favoritesOnly);
  const [procOnly, setProcOnly] = useState(processedOnly);
  const [isPlaying, setIsPlaying] = useState(true);
  const [musicOn, setMusicOn] = useState(true);
  const [showUI, setShowUI] = useState(true);

  // Pool lives in a ref so `advance` never needs to be recreated (stable callback,
  // stable interval, no timer restarts during playback).
  const poolRef = useRef<LibraryImage[]>([]);
  const posRef = useRef(0);
  const playRef = useRef(true);
  playRef.current = isPlaying;

  // Build the initial pool synchronously so slots are ready on first render.
  // fav and proc combine (both apply when both are on) rather than one
  // replacing the other, same as the Gallery page's own filters.
  const buildPool = useCallback((src: LibraryImage[], fav: boolean, proc: boolean) => {
    const filtered = src.filter(i => (!fav || i.isFavorite) && (!proc || i.isProcessed));
    const pool = filtered.length > 0 ? filtered : src;
    return inOrder ? pool : fisherYates(pool);
  }, [inOrder]);

  const initSlot = (pool: LibraryImage[]): SlotState => ({
    active: 0,
    s0: pool[0],
    s1: pool[Math.min(1, pool.length - 1)],
  });

  const [slot, dispatch] = useReducer(slotReducer, undefined, () => {
    const pool = buildPool(images, favoritesOnly, processedOnly);
    poolRef.current = pool;
    posRef.current = 0;
    return initSlot(pool);
  });

  // Motion per slide layer. Fixed for the run, so `advance` stays stable.
  const [motions] = useState<[SlideMotion, SlideMotion]>(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    return [motionForSlot(slideshowStyle, 0, reduced), motionForSlot(slideshowStyle, 1, reduced)];
  });
  const activeRef = useRef<0 | 1>(0);

  /** Warm what the layer that will show this picture is going to ask for. */
  const warm = useCallback((image: LibraryImage, layer: 0 | 1) => {
    if (motions[layer] === 'zoomOut') {
      preload(slideImageUrl(image, ZOOM_SLIDE_MAX_DIMENSION));
      void loadSlideFocus(image.path);
    } else {
      preload(slideImageUrl(image));
    }
  }, [motions]);
  useEffect(() => clearSlideFocusCache, []);

  // Stable advance, reads from refs.
  const advance = useCallback((dir: 1 | -1 = 1) => {
    if (!playRef.current) return;
    const pool = poolRef.current;
    const nextPos = ((posRef.current + dir) % pool.length + pool.length) % pool.length;
    posRef.current = nextPos;
    const next = pool[nextPos];
    dispatch({ type: 'ADVANCE', next });
    // The layers take turns, so the image after that goes to the one showing now.
    const showing = activeRef.current;
    activeRef.current = showing === 0 ? 1 : 0;
    warm(pool[(nextPos + 1) % pool.length], showing);
  }, [warm]);

  // Rebuild pool when favOnly or procOnly changes, intentional user action, interruption OK.
  useEffect(() => {
    const pool = buildPool(images, favOnly, procOnly);
    poolRef.current = pool;
    posRef.current = 0;
    dispatch({ type: 'RESET', s0: pool[0], s1: pool[Math.min(1, pool.length - 1)] });
    activeRef.current = 0;
    const upcoming = pool[Math.min(2, pool.length - 1)];
    if (upcoming) warm(upcoming, 0);
  }, [favOnly, procOnly, buildPool, images, warm]);

  // Preload the 3rd image on first mount (slots already hold 0 and 1).
  useEffect(() => {
    const pool = poolRef.current;
    if (pool.length > 2) warm(pool[2], 0);
  }, [warm]);

  // Auto-advance timer, set again for each slide: its length depends on the motion, and a manual skip starts it over.
  useEffect(() => {
    if (!isPlaying) return;
    const id = setTimeout(() => advance(1), slideDurationMs(motions[slot.active]));
    return () => clearTimeout(id);
  }, [isPlaying, advance, motions, slot.active, slot.s0.path, slot.s1.path]);

  // Ambient background music, loops, follows isPlaying, fully cleans up on exit.
  const audioRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const audio = new Audio('/planetarium_ambient.mp3');
    audio.loop = true;
    audio.volume = 0.35;
    audioRef.current = audio;
    audio.play().catch(() => {});
    return () => {
      audio.pause();
      audio.src = '';
      audioRef.current = null;
    };
  }, []);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying && musicOn) audio.play().catch(() => {});
    else audio.pause();
  }, [isPlaying, musicOn]);

  // Fullscreen, enter on mount, track state so we can show a re-enter button
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    document.documentElement.requestFullscreen?.().catch(() => {});
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.exitFullscreen?.().catch(() => {});
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }, []);

  // Keyboard
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Let the browser handle Escape for fullscreen exit natively; don't exit the slideshow
      if (e.key === ' ') { e.preventDefault(); setIsPlaying(p => !p); }
      if (e.key === 'ArrowRight') { e.preventDefault(); advance(1); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); advance(-1); }
      if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggleFullscreen(); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [advance, toggleFullscreen]);

  // Auto-hide UI
  const uiTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const resetUI = useCallback(() => {
    setShowUI(true);
    clearTimeout(uiTimer.current);
    uiTimer.current = setTimeout(() => setShowUI(false), 3500);
  }, []);
  useEffect(() => { resetUI(); return () => clearTimeout(uiTimer.current); }, [resetUI]);

  const current = slot.active === 0 ? slot.s0 : slot.s1;

  function handleFavorite(img: LibraryImage) {
    const next = !img.isFavorite;
    dispatch({ type: 'PATCH_FAV', path: img.path, isFavorite: next });
    onToggleFavorite?.({ ...img, isFavorite: next });
  }

  return (
    <div
      className="fixed inset-0 z-[100] bg-black overflow-hidden"
      style={{ cursor: showUI ? 'default' : 'none' }}
      onMouseMove={resetUI}
    >
      <BodyScrollLock />
      {/* Two composited layers, only transform + opacity, no layout */}
      <SlideLayer image={slot.s0} opacity={slot.active === 0 ? 1 : 0} motion={motions[0]} rotateCCW={rotateCCW} />
      <SlideLayer image={slot.s1} opacity={slot.active === 1 ? 1 : 0} motion={motions[1]} rotateCCW={rotateCCW} />

      {/* Click-to-exit backdrop, sits between slides and UI, invisible */}
      <div className="absolute inset-0 z-10" onClick={onExit} />

      {/* Always-visible object info, never fades with the controls */}
      {showInfo && (
        <div
          className="absolute top-0 left-0 right-0 z-[15] px-8 pt-8 pb-20 pointer-events-none"
          style={{ background: 'linear-gradient(to bottom, rgba(0,0,0,0.6) 0%, transparent 100%)' }}
        >
          <p className="text-white font-display text-2xl font-bold drop-shadow-lg leading-tight">
            {current.objectName}
          </p>
          {current.objectType && (
            <p className="text-white/60 text-sm mt-1 uppercase tracking-widest">
              {current.objectType}
            </p>
          )}
          {current.distanceLy != null && (
            <p className="text-white/40 text-xs mt-1">
              {t('slideshowMode.distanceLy', { value: formatNumber(current.distanceLy) })}
            </p>
          )}
        </div>
      )}

      {/* UI overlay */}
      <div
        className="absolute inset-0 z-20 flex flex-col"
        style={{
          opacity: showUI ? 1 : 0,
          transition: 'opacity 0.6s ease',
          pointerEvents: showUI ? 'auto' : 'none',
        }}
        onClick={e => e.stopPropagation()}
      >
        {/* Top, exit + controls (no object info here anymore) */}
        <div
          className="flex-shrink-0 flex items-start justify-between px-8 pt-8 pb-20"
          style={{ background: 'linear-gradient(to bottom, rgba(0,0,0,0.72) 0%, transparent 100%)' }}
        >
          <div />
          <div className="flex items-center gap-2">
            {onToggleFavorite && <Tip text={current.isFavorite ? t('slideshowMode.removeFromFavorites') : t('slideshowMode.addToFavorites')} describe={false} className="inline-flex">
              <button
                type="button"
                onClick={() => handleFavorite(current)}
                aria-label={current.isFavorite ? t('slideshowMode.removeFromFavorites') : t('slideshowMode.addToFavorites')}
                className={`p-2.5 rounded-full backdrop-blur-md transition-all ${
                  current.isFavorite
                    ? 'bg-rose-500/80 text-white'
                    : 'bg-white/10 text-white/60 hover:bg-white/20 hover:text-white'
                }`}
              >
                <Heart className={`w-5 h-5 ${current.isFavorite ? 'fill-current' : ''}`} />
              </button>
            </Tip>}
            <Tip text={isFullscreen ? t('slideshowMode.exitFullscreen') : t('slideshowMode.enterFullscreen')} describe={false} className="inline-flex">
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? t('slideshowMode.exitFullscreen') : t('slideshowMode.enterFullscreen')}
                className="p-2.5 rounded-full backdrop-blur-md bg-white/10 text-white/60 hover:bg-white/20 hover:text-white transition-all"
              >
                {isFullscreen ? <Minimize className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
              </button>
            </Tip>
            <Tip text={t('slideshowMode.exit')} describe={false} className="inline-flex">
              <button
                type="button"
                onClick={onExit}
                aria-label={t('slideshowMode.exit')}
                className="p-2.5 rounded-full backdrop-blur-md bg-white/10 text-white/60 hover:bg-white/20 hover:text-white transition-all"
              >
                <X className="w-5 h-5" />
              </button>
            </Tip>
          </div>
        </div>

        <div className="flex-1" />

        {/* Bottom, controls */}
        <div
          className="flex-shrink-0 flex flex-col items-center gap-5 px-8 pb-8 pt-20"
          style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.72) 0%, transparent 100%)' }}
        >
          {/* Source pill + processed toggle + music toggle */}
          <div className="flex items-center gap-3">
            {onToggleFavorite && <><div
              className="flex items-center gap-0.5 rounded-full p-1"
              style={{ background: 'rgba(255,255,255,0.12)', backdropFilter: 'blur(8px)' }}
            >
              <button
                onClick={() => setFavOnly(false)}
                className={`px-5 py-1.5 rounded-full text-sm font-medium transition-all ${
                  !favOnly ? 'bg-white text-slate-900' : 'text-white/60 hover:text-white'
                }`}
              >
                {t('slideshowMode.allImages')}
              </button>
              <button
                onClick={() => setFavOnly(true)}
                className={`flex items-center gap-1.5 px-5 py-1.5 rounded-full text-sm font-medium transition-all ${
                  favOnly ? 'bg-white text-slate-900' : 'text-white/60 hover:text-white'
                }`}
              >
                <Heart className={`w-3.5 h-3.5 ${favOnly ? 'fill-current text-rose-500' : ''}`} />
                {t('slideshowMode.favorites')}
              </button>
            </div>
            {/* A separate pill, not a third segment: processed and favorites are
                independent axes, not one exclusive choice. */}
            <button
              onClick={() => setProcOnly(p => !p)}
              className={`flex items-center gap-1.5 px-5 py-1.5 rounded-full text-sm font-medium transition-all ${
                procOnly ? 'bg-white text-slate-900' : 'text-white/60 hover:text-white'
              }`}
              style={{ background: procOnly ? undefined : 'rgba(255,255,255,0.12)', backdropFilter: 'blur(8px)' }}
            >
              <Sparkles className={`w-3.5 h-3.5 ${procOnly ? 'text-accent-500' : ''}`} />
              {t('slideshowMode.processed')}
            </button></>}
            <Tip text={musicOn ? t('slideshowMode.muteMusic') : t('slideshowMode.unmuteMusic')} describe={false} className="inline-flex">
              <button
                type="button"
                onClick={() => setMusicOn(p => !p)}
                aria-label={musicOn ? t('slideshowMode.muteMusic') : t('slideshowMode.unmuteMusic')}
                className="p-2.5 rounded-full transition-all"
                style={{ background: 'rgba(255,255,255,0.12)', backdropFilter: 'blur(8px)' }}
              >
                {musicOn
                  ? <Volume2 className="w-4 h-4 text-white/70" />
                  : <VolumeX className="w-4 h-4 text-white/30" />
                }
              </button>
            </Tip>
          </div>

          {/* Playback */}
          <div className="flex items-center gap-4">
            <Tip text={t('slideshowMode.previous')} describe={false} className="inline-flex">
              <button
                type="button"
                onClick={() => advance(-1)}
                aria-label={t('slideshowMode.previous')}
                className="p-2.5 rounded-full bg-white/10 text-white/60 hover:bg-white/20 hover:text-white transition-all"
                style={{ backdropFilter: 'blur(8px)' }}
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            </Tip>
            <Tip text={isPlaying ? t('slideshowMode.pause') : t('slideshowMode.play')} describe={false} className="inline-flex">
              <button
                type="button"
                onClick={() => setIsPlaying(p => !p)}
                aria-label={isPlaying ? t('slideshowMode.pause') : t('slideshowMode.play')}
                className="p-4 rounded-full bg-white/15 text-white hover:bg-white/25 transition-all"
                style={{ backdropFilter: 'blur(8px)' }}
              >
                {isPlaying
                  ? <Pause className="w-6 h-6" />
                  : <Play className="w-6 h-6 ml-0.5" />
                }
              </button>
            </Tip>
            <Tip text={t('slideshowMode.next')} describe={false} className="inline-flex">
              <button
                type="button"
                onClick={() => advance(1)}
                aria-label={t('slideshowMode.next')}
                className="p-2.5 rounded-full bg-white/10 text-white/60 hover:bg-white/20 hover:text-white transition-all"
                style={{ backdropFilter: 'blur(8px)' }}
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </Tip>
          </div>

          <p className="text-white/30 text-xs tracking-wide select-none">
            {t('slideshowMode.hint')}
          </p>
        </div>
      </div>
    </div>
  );
}
