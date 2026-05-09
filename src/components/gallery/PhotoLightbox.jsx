'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import DownloadModal from '@/components/download/DownloadModal';
import styles from './PhotoLightbox.module.css';

const ZOOM_LEVELS = [1, 1.5, 2, 3];
const PREFETCH_THRESHOLD = 5;
const PRELOAD_RANGE = 2; // preload this many images ahead/behind

export default function PhotoLightbox({
  photos,
  initialIndex = 0,
  isOpen,
  onClose,
  totalCount,
  onLoadMore,
  presignUrl = '/api/photos/download/presign',
  enableDisplayGen = true,
}) {
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [fullLoaded, setFullLoaded] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  // pan stored in ref — updated via direct DOM transform to avoid 120 re-renders/sec on drag
  const panRef = useRef({ x: 0, y: 0 });
  const imgRef = useRef(null);
  const preloadedRef = useRef(new Set());
  const displayGenRef = useRef(new Set()); // track photos we've already requested display gen for
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  // Locally generated displayUrls indexed by photo.id. Replaces the old pattern
  // that mutated `photo.displayUrl` directly (mutating parent-owned props).
  const [displayUrlMap, setDisplayUrlMap] = useState(new Map());

  // Render-time reset when the lightbox opens or jumps to a different photo
  // from outside. setState during render is the React 19 "store-prev-prop-in-state"
  // pattern; it's the recommended way to react to prop changes without
  // putting setState calls in an effect body.
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  const [prevInitialIndex, setPrevInitialIndex] = useState(initialIndex);
  if (prevIsOpen !== isOpen || prevInitialIndex !== initialIndex) {
    setPrevIsOpen(isOpen);
    setPrevInitialIndex(initialIndex);
    if (isOpen) {
      setCurrentIndex(initialIndex);
      setFullLoaded(false);
    }
  }

  // Render-time reset when the user navigates to the next/prev photo.
  // The DOM/ref side-effects move to a separate useEffect below — those
  // can't go in render and aren't setState, so they don't trigger the rule.
  const [prevCurrentIndex, setPrevCurrentIndex] = useState(currentIndex);
  if (prevCurrentIndex !== currentIndex) {
    setPrevCurrentIndex(currentIndex);
    setZoomIndex(0);
    setFullLoaded(false);
  }

  useEffect(() => {
    panRef.current = { x: 0, y: 0 };
    if (imgRef.current) imgRef.current.style.transform = 'scale(1) translate(0px, 0px)';
  }, [currentIndex]);

  // Lazily generate display image for photos that don't have one yet
  useEffect(() => {
    if (!isOpen || !enableDisplayGen) return;
    const photo = photos[currentIndex];
    if (!photo || !photo.id) return;
    if (photo.displayUrl || displayUrlMap.has(photo.id)) return;
    if (displayGenRef.current.has(photo.id)) return;
    displayGenRef.current.add(photo.id);

    const controller = new AbortController();
    fetch('/api/photos/display', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ photoId: photo.id }),
      signal: controller.signal,
    })
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (data?.displayUrl) {
          // Store locally — never mutate the parent-owned photos array.
          setDisplayUrlMap((m) => {
            const next = new Map(m);
            next.set(photo.id, data.displayUrl);
            return next;
          });
          setFullLoaded(false);
        }
      })
      .catch((err) => {
        if (err.name !== 'AbortError') { /* fall back to original URL silently */ }
      });

    return () => controller.abort();
  }, [isOpen, currentIndex, photos, enableDisplayGen, displayUrlMap]);

  // Preload adjacent display-quality images so next/prev feels instant
  useEffect(() => {
    if (!isOpen) return;
    for (let offset = -PRELOAD_RANGE; offset <= PRELOAD_RANGE; offset++) {
      const idx = currentIndex + offset;
      if (idx < 0 || idx >= photos.length || idx === currentIndex) continue;
      const p = photos[idx];
      const preloadUrl =
        (p?.id && displayUrlMap.get(p.id)) || p?.displayUrl || p?.url;
      if (preloadUrl && !preloadedRef.current.has(preloadUrl)) {
        preloadedRef.current.add(preloadUrl);
        const img = new Image();
        img.src = preloadUrl;
      }
    }
  }, [currentIndex, isOpen, photos, displayUrlMap]);

  useEffect(() => {
    if (!isOpen) return;
    if (photos.length > 0 && currentIndex >= photos.length - PREFETCH_THRESHOLD) {
      onLoadMore?.();
    }
  }, [currentIndex, photos.length, isOpen, onLoadMore]);

  useEffect(() => {
    if (!isOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [isOpen]);

  const scale = ZOOM_LEVELS[zoomIndex];
  const isZoomed = scale > 1;

  // Apply CSS transform directly to the img DOM node — avoids React re-render on every drag tick.
  // Declared before any hook that references it to avoid TDZ errors.
  const applyTransform = useCallback((s, pan) => {
    if (imgRef.current) {
      imgRef.current.style.transform = `scale(${s}) translate(${pan.x / s}px, ${pan.y / s}px)`;
    }
  }, []);

  // Sync transform whenever scale changes (zoom in/out buttons, keyboard shortcuts)
  useEffect(() => {
    applyTransform(scale, panRef.current);
  }, [scale, applyTransform]);

  const goNext = useCallback(() => {
    setCurrentIndex((i) => Math.min(i + 1, photos.length - 1));
  }, [photos.length]);

  const goPrev = useCallback(() => {
    setCurrentIndex((i) => Math.max(i - 1, 0));
  }, []);

  const zoomIn = useCallback(() => {
    setZoomIndex((i) => Math.min(i + 1, ZOOM_LEVELS.length - 1));
  }, []);

  const zoomOut = useCallback(() => {
    setZoomIndex((i) => {
      const next = Math.max(i - 1, 0);
      if (next === 0) {
        panRef.current = { x: 0, y: 0 };
        applyTransform(ZOOM_LEVELS[0], { x: 0, y: 0 });
      }
      return next;
    });
  }, [applyTransform]);

  const resetZoom = useCallback(() => {
    setZoomIndex(0);
    panRef.current = { x: 0, y: 0 };
    applyTransform(1, { x: 0, y: 0 });
  }, [applyTransform]);

  const handleDownloadClick = useCallback(() => {
    setShowDownloadModal(true);
  }, []);

  const handleDownloadConfirm = useCallback(async ({ label }) => {
    const photo = photos[currentIndex];
    if (!photo?.s3_key) return;
    setShowDownloadModal(false);
    try {
      const body = { keys: [photo.s3_key] };
      if (label) body.label = label;
      const resp = await fetch(presignUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!resp.ok) throw new Error('Presign failed');
      const { urls } = await resp.json();
      if (urls?.[0]?.url) {
        const iframe = document.createElement('iframe');
        iframe.style.display = 'none';
        iframe.src = urls[0].url;
        document.body.appendChild(iframe);
        setTimeout(() => iframe.remove(), 15000);
      }
    } catch {
      if (photo.url) window.open(photo.url, '_blank');
    }
  }, [photos, currentIndex, presignUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      // Don't handle keys when the download modal is open
      if (showDownloadModal) return;
      switch (e.key) {
        case 'ArrowRight': goNext(); break;
        case 'ArrowLeft': goPrev(); break;
        case 'Escape': onClose(); break;
        case '+':
        case '=': zoomIn(); break;
        case '-': zoomOut(); break;
        case '0': resetZoom(); break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, showDownloadModal, goNext, goPrev, onClose, zoomIn, zoomOut, resetZoom]);

  const handleWheel = useCallback((e) => {
    e.preventDefault();
    if (e.deltaY < 0) zoomIn();
    else zoomOut();
  }, [zoomIn, zoomOut]);

  const handleMouseDown = useCallback((e) => {
    if (!isZoomed) return;
    e.preventDefault();
    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX, y: e.clientY,
      panX: panRef.current.x, panY: panRef.current.y,
    };
  }, [isZoomed]);

  const handleMouseMove = useCallback((e) => {
    if (!isDragging) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    const newPan = { x: dragStartRef.current.panX + dx, y: dragStartRef.current.panY + dy };
    panRef.current = newPan;
    // Write directly to DOM — no setState, no React re-render on every mousemove tick
    applyTransform(scale, newPan);
  }, [isDragging, scale, applyTransform]);

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
  }, []);

  const handleOverlayClick = useCallback((e) => {
    if (showDownloadModal) return;
    if (e.target === e.currentTarget) onClose();
  }, [onClose, showDownloadModal]);

  // Guard portal rendering against SSR (document is undefined on server). The
  // previous mount-state pattern was redundant with `isOpen` (which is false
  // on server) plus this typeof check.
  if (typeof document === 'undefined' || !isOpen || photos.length === 0) return null;

  const photo = photos[currentIndex];
  if (!photo) return null;

  const displayTotal = totalCount || photos.length;
  const localDisplayUrl = (photo.id && displayUrlMap.get(photo.id)) || photo.displayUrl;

  return createPortal(
    <div className={styles.overlay} onClick={handleOverlayClick}>
      {/* Top toolbar */}
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <button type="button" className={styles.toolbarBtn} onClick={onClose} aria-label="Close">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <span className={styles.counter}>
          {currentIndex + 1} of {displayTotal}
        </span>

        <div className={styles.toolbarRight}>
          <button type="button" className={styles.toolbarBtn} onClick={handleDownloadClick} aria-label="Download">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
          </button>
        </div>
      </div>

      {/* Navigation arrows */}
      <button
        type="button"
        className={`${styles.navArrow} ${styles.navPrev}`}
        onClick={goPrev}
        disabled={currentIndex === 0}
        aria-label="Previous photo"
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
      </button>

      <button
        type="button"
        className={`${styles.navArrow} ${styles.navNext}`}
        onClick={goNext}
        disabled={currentIndex === photos.length - 1}
        aria-label="Next photo"
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
      </button>

      {/* Image — always shows something immediately */}
      <div
        className={`${styles.imageContainer} ${isZoomed ? styles.zoomed : ''} ${isDragging ? styles.dragging : ''}`}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      >
        {/* Main visible image: shows thumbnail instantly from grid cache,
            then swaps to display-quality (1920px) once preloaded.
            Falls back to full-res url if no displayUrl exists. */}
        <img
          ref={imgRef}
          key={`img-${photo.id || currentIndex}`}
          src={fullLoaded ? (localDisplayUrl || photo.url) : (photo.thumbnailUrl || localDisplayUrl || photo.url)}
          alt={`Photo ${currentIndex + 1}`}
          className={styles.image}
          draggable={false}
        />

        {/* Hidden preloader: loads display-quality (1920px) in background.
            When done, browser caches it, and we swap the src above (instant). */}
        {photo.thumbnailUrl && !fullLoaded && (
          <img
            key={`preload-${photo.id || currentIndex}`}
            src={localDisplayUrl || photo.url}
            alt=""
            className={styles.preloader}
            onLoad={() => setFullLoaded(true)}
            onError={() => setFullLoaded(true)}
            aria-hidden="true"
          />
        )}

        {/* Loading indicator — only when showing thumbnail, not full-res */}
        {photo.thumbnailUrl && !fullLoaded && (
          <div className={styles.imageSpinner}>
            <div className={styles.spinnerRing} />
          </div>
        )}
      </div>

      {/* Zoom controls */}
      <div className={styles.zoomControls}>
        <button
          type="button"
          className={styles.zoomBtn}
          onClick={zoomOut}
          disabled={zoomIndex === 0}
          aria-label="Zoom out"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" d="M5 12h14" />
          </svg>
        </button>
        <span className={styles.zoomLevel}>{Math.round(scale * 100)}%</span>
        <button
          type="button"
          className={styles.zoomBtn}
          onClick={zoomIn}
          disabled={zoomIndex === ZOOM_LEVELS.length - 1}
          aria-label="Zoom in"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" d="M12 5v14M5 12h14" />
          </svg>
        </button>
        {isZoomed && (
          <button
            type="button"
            className={styles.zoomBtn}
            onClick={resetZoom}
            aria-label="Reset zoom"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5v-4m0 4h-4m4 0l-5-5" />
            </svg>
          </button>
        )}
      </div>

      <DownloadModal
        isOpen={showDownloadModal}
        onClose={() => setShowDownloadModal(false)}
        onConfirm={handleDownloadConfirm}
        photos={photo ? [photo] : []}
      />
    </div>,
    document.body
  );
}
