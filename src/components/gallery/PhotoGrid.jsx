'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import PhotoCard from './PhotoCard';
import { PhotoLightbox } from '@/components/gallery';
import { Skeleton, EmptyState } from '@/components/ui';
import styles from './PhotoGrid.module.css';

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
  sentinelRef: _sentinelRef,
}) {
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const sentinelRef = useRef(null);
  const loadingRef = useRef(false);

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

  // IntersectionObserver-based infinite load: fires when the sentinel below
  // the grid scrolls into view. Uses page scroll, not an inner container.
  useEffect(() => {
    if (!onLoadMore || !hasMore) return;
    const el = sentinelRef.current;
    if (!el) return;

    const io = new IntersectionObserver(
      (entries) => {
        const [entry] = entries;
        if (!entry.isIntersecting || loadingRef.current) return;
        loadingRef.current = true;
        Promise.resolve(onLoadMore()).finally(() => {
          loadingRef.current = false;
        });
      },
      { rootMargin: '600px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [onLoadMore, hasMore, photos.length]);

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
      <div className={styles.grid}>
        {photos.map((photo, index) => (
          <div key={photo.id} className={styles.gridItem}>
            <PhotoCard
              photo={photo}
              index={index}
              onClick={openLightbox}
              selected={selectable ? selectedIds.has(photo.id) : false}
              onSelect={selectable ? toggleSelect : undefined}
              showBadge={showBadges}
            />
          </div>
        ))}
      </div>

      {hasMore && <div ref={sentinelRef} className={styles.sentinel} />}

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
