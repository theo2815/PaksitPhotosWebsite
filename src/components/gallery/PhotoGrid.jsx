'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { FixedSizeGrid } from 'react-window';
import PhotoCard from './PhotoCard';
import { PhotoLightbox } from '@/components/gallery';
import { Skeleton, EmptyState } from '@/components/ui';
import styles from './PhotoGrid.module.css';

const GAP = 12;
const MIN_COL_WIDTH = 180;
const MOBILE_MIN_COL_WIDTH = 140;

export default function PhotoGrid({
  photos = [],
  loading = false,
  emptyTitle = 'No photos yet',
  emptyDescription = 'Photos will appear here once uploaded.',
  showBadges = false,
  selectable = false,
  loadingMore = false,
  totalCount,
  onLoadMore,
  hasMore = false,
  // sentinelRef kept for backward-compat callers but unused in virtualized mode
  sentinelRef: _sentinelRef,
}) {
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const containerRef = useRef(null);
  const loadingRef = useRef(false);

  // Measure container dimensions with ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setContainerSize({ width, height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { cols, colWidth, rowHeight } = useMemo(() => {
    const { width } = containerSize;
    if (width === 0) return { cols: 4, colWidth: 195, rowHeight: 207 };
    const isMobile = width < 640;
    const minW = isMobile ? MOBILE_MIN_COL_WIDTH : MIN_COL_WIDTH;
    const cols = Math.max(2, Math.floor((width + GAP) / (minW + GAP)));
    const colWidth = Math.floor(width / cols);
    return { cols, colWidth, rowHeight: colWidth + GAP };
  }, [containerSize.width]);

  const rowCount = Math.ceil(photos.length / cols);

  const toggleSelect = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const openLightbox = useCallback((index) => setLightboxIndex(index), []);
  const closeLightbox = useCallback(() => setLightboxIndex(null), []);

  // Trigger infinite load when scrolled within half a viewport of the bottom
  const handleScroll = useCallback(({ scrollTop }) => {
    if (!onLoadMore || loadingRef.current || !hasMore) return;
    const totalGridHeight = rowCount * rowHeight;
    const viewHeight = containerSize.height;
    if (totalGridHeight - scrollTop - viewHeight < viewHeight * 0.6) {
      loadingRef.current = true;
      Promise.resolve(onLoadMore()).finally(() => {
        loadingRef.current = false;
      });
    }
  }, [onLoadMore, hasMore, rowCount, rowHeight, containerSize.height]);

  // Render function passed to FixedSizeGrid — useCallback keeps it stable
  const Cell = useCallback(({ columnIndex, rowIndex, style }) => {
    const index = rowIndex * cols + columnIndex;
    if (index >= photos.length) return <div style={style} />;
    const photo = photos[index];
    return (
      <div style={{ ...style, padding: GAP / 2, boxSizing: 'border-box' }}>
        <PhotoCard
          photo={photo}
          index={index}
          onClick={openLightbox}
          selected={selectable ? selectedIds.has(photo.id) : false}
          onSelect={selectable ? toggleSelect : undefined}
          showBadge={showBadges}
        />
      </div>
    );
  }, [photos, cols, openLightbox, selectable, selectedIds, toggleSelect, showBadges]);

  if (loading) {
    return (
      <div className={styles.grid}>
        {Array.from({ length: 12 }).map((_, i) => (
          <Skeleton key={i} className={styles.skeletonItem} />
        ))}
      </div>
    );
  }

  if (photos.length === 0) {
    return (
      <EmptyState
        icon={
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909M3.75 21h16.5A2.25 2.25 0 0022.5 18.75V5.25A2.25 2.25 0 0020.25 3H3.75A2.25 2.25 0 001.5 5.25v13.5A2.25 2.25 0 003.75 21z" />
          </svg>
        }
        title={emptyTitle}
        description={emptyDescription}
      />
    );
  }

  return (
    <>
      {/* Fills available height; parent must have a defined height or flex layout */}
      <div ref={containerRef} className={styles.virtualContainer}>
        {containerSize.width > 0 && containerSize.height > 0 && (
          <FixedSizeGrid
            columnCount={cols}
            columnWidth={colWidth}
            height={containerSize.height}
            rowCount={rowCount}
            rowHeight={rowHeight}
            width={containerSize.width}
            onScroll={handleScroll}
            overscanRowCount={3}
          >
            {Cell}
          </FixedSizeGrid>
        )}
      </div>

      {loadingMore && (
        <div className={styles.loadingMore}>
          <Skeleton width={40} height={40} variant="circular" />
        </div>
      )}

      <PhotoLightbox
        photos={photos}
        initialIndex={lightboxIndex ?? 0}
        isOpen={lightboxIndex !== null}
        onClose={closeLightbox}
        totalCount={totalCount ?? photos.length}
        onLoadMore={onLoadMore}
      />
    </>
  );
}
