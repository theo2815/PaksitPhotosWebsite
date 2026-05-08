'use client';

import { memo, useState, useCallback } from 'react';
import Image from 'next/image';
import { Button, EmptyState, Skeleton } from '@/components/ui';
import { PhotoLightbox } from '@/components/gallery';
import DownloadModal from '@/components/download/DownloadModal';
import styles from './SearchResults.module.css';

// Memoized to prevent all thumbnails re-rendering when a single item is selected/deselected
const ResultThumbnail = memo(function ResultThumbnail({ photo, index, selected, onToggle, onOpen, disabled }) {
  const [loaded, setLoaded] = useState(false);

  return (
    <div
      className={`${styles.photoItem} ${selected ? styles.photoItemSelected : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`Photo match ${index + 1}, ${photo.similarity}% similarity`}
    >
      {!loaded && <Skeleton height="100%" className={styles.photoSkeleton} />}
      <Image
        src={photo.thumbnailUrl || photo.url}
        alt={`Match ${index + 1}`}
        fill
        sizes="(max-width: 640px) 50vw, 200px"
        className={`${styles.photoImage} ${loaded ? styles.photoImageLoaded : ''}`}
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onClick={() => !disabled && onOpen(index)}
        unoptimized
      />
      <div className={styles.photoBadge}>
        {Math.round(photo.similarity)}%
      </div>
      <button
        type="button"
        className={`${styles.selectCheck} ${selected ? styles.selectCheckActive : ''}`}
        onClick={(e) => { e.stopPropagation(); onToggle(photo.id); }}
        disabled={disabled}
        aria-label={selected ? 'Deselect photo' : 'Select photo'}
      >
        {selected ? (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z" />
          </svg>
        ) : null}
      </button>
    </div>
  );
}, (prev, next) =>
  prev.photo.id === next.photo.id &&
  prev.selected === next.selected &&
  prev.disabled === next.disabled &&
  prev.index === next.index
);

export default function SearchResults({
  results,
  searching = false,
  status,
  onNewSearch,
  onDownloadSelected,
  downloadProgress,
  downloading = false,
}) {
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [showDownloadModal, setShowDownloadModal] = useState(false);

  const matches = results?.matches || [];
  const total = results?.total || 0;
  const busy = downloading;

  const toggleSelect = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    if (selectedIds.size === matches.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(matches.map((m) => m.id)));
    }
  }, [matches, selectedIds.size]);

  const handleDownloadClick = useCallback(() => {
    if (selectedIds.size === 0) return;
    setShowDownloadModal(true);
  }, [selectedIds.size]);

  const handleDownloadConfirm = useCallback(async ({ label }) => {
    setShowDownloadModal(false);
    const selected = matches.filter((m) => selectedIds.has(m.id));
    await onDownloadSelected?.(selected, { label });
  }, [selectedIds, matches, onDownloadSelected]);

  // Single download is handled via the lightbox download button (which uses DownloadModal).
  // This callback is kept for backwards compatibility but is no longer called directly.

  const STATUS_LABELS = {
    uploading: 'Uploading images\u2026',
    analyzing: 'Analyzing faces\u2026',
  };

  if (searching) {
    return (
      <div className={styles.container}>
        <div className={styles.searchingState}>
          <div className={styles.searchingSpinner} />
          <div className={styles.searchingInfo}>
            <h3 className={styles.searchingTitle}>
              {status ? STATUS_LABELS[status] || 'Searching faces\u2026' : 'Searching faces\u2026'}
            </h3>
            <p className={styles.searchingDescription}>
              This may take a few seconds depending on the collection size
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!results) return null;

  if (total === 0) {
    return (
      <div className={styles.container}>
        <EmptyState
          icon={
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.182 16.318A4.486 4.486 0 0012.016 15a4.486 4.486 0 00-3.198 1.318M21 12a9 9 0 11-18 0 9 9 0 0118 0zM9.75 9.75c0 .414-.168.75-.375.75S9 10.164 9 9.75 9.168 9 9.375 9s.375.336.375.75zm-.375 0h.008v.015h-.008V9.75zm5.625 0c0 .414-.168.75-.375.75s-.375-.336-.375-.75.168-.75.375-.75.375.336.375.75zm-.375 0h.008v.015h-.008V9.75z" />
            </svg>
          }
          title="No matches found"
          description="No photos matching this face were found. Try a different photo with a clearer face, or search a different event."
          action={{ label: 'New Search', onClick: onNewSearch }}
        />
      </div>
    );
  }

  const downloadPct = downloadProgress
    ? Math.round((downloadProgress.current / downloadProgress.total) * 100)
    : 0;

  return (
    <div className={`${styles.container} ${busy ? styles.containerBusy : ''}`}>
      {/* Download overlay with progress */}
      {downloading && (
        <div className={styles.downloadOverlay}>
          <div className={styles.downloadContent}>
            <div className={styles.downloadSpinner} />
            <span className={styles.downloadLabel}>
              {downloadProgress?.phase === 'preparing'
                ? 'Preparing download…'
                : downloadProgress && downloadProgress.current < downloadProgress.total
                  ? `Starting downloads… ${downloadProgress.current} of ${downloadProgress.total}`
                  : 'Downloads started!'}
            </span>
            {downloadProgress && (
              <>
                <div className={styles.progressTrack}>
                  <div className={styles.progressFill} style={{ width: `${downloadPct}%` }} />
                </div>
                <span className={styles.downloadPct}>{downloadPct}%</span>
              </>
            )}
          </div>
        </div>
      )}

      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <h3 className={styles.resultCount}>
            {total} match{total !== 1 ? 'es' : ''} found
          </h3>
          <button
            type="button"
            className={styles.selectAllBtn}
            onClick={toggleSelectAll}
            disabled={busy}
          >
            {selectedIds.size === matches.length ? 'Deselect all' : 'Select all'}
          </button>
        </div>
        <div className={styles.headerRight}>
          {selectedIds.size > 0 && (
            <Button
              variant="primary"
              size="md"
              onClick={handleDownloadClick}
              loading={downloading}
              disabled={busy}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              Download {selectedIds.size} photo{selectedIds.size !== 1 ? 's' : ''}
            </Button>
          )}
          <Button variant="outline" size="md" onClick={onNewSearch} disabled={busy}>
            New Search
          </Button>
        </div>
      </div>

      <div className={styles.grid}>
        {matches.map((photo, index) => (
          <ResultThumbnail
            key={photo.id}
            photo={photo}
            index={index}
            selected={selectedIds.has(photo.id)}
            onToggle={toggleSelect}
            onOpen={setLightboxIndex}
            disabled={busy}
          />
        ))}
      </div>

      {!busy && (
        <PhotoLightbox
          photos={matches}
          initialIndex={lightboxIndex ?? 0}
          isOpen={lightboxIndex !== null}
          onClose={() => setLightboxIndex(null)}
          totalCount={total}
        />
      )}

      <DownloadModal
        isOpen={showDownloadModal}
        onClose={() => setShowDownloadModal(false)}
        onConfirm={handleDownloadConfirm}
        photos={matches.filter((m) => selectedIds.has(m.id))}
        loading={downloading}
      />
    </div>
  );
}
