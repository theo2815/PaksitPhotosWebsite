'use client';

import { useState, useCallback, useRef } from 'react';
import Image from 'next/image';
import { useSearch } from '@/hooks/useSearch';
import { Button, Skeleton, EmptyState } from '@/components/ui';
import { PhotoLightbox } from '@/components/gallery';
import DownloadModal from '@/components/download/DownloadModal';
import { downloadPhotos } from '@/lib/utils/downloadManager';
import styles from './EventFaceSearch.module.css';

const ACCEPTED_TYPES = ['image/jpeg', 'image/png'];
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_IMAGES = 5;

function ResultThumbnail({ photo, index, selected, onToggle, onOpen, disabled }) {
  const [loaded, setLoaded] = useState(false);

  return (
    <div
      className={`${styles.resultItem} ${selected ? styles.resultItemSelected : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`Match ${index + 1}, ${photo.similarity}% similar`}
    >
      {!loaded && <Skeleton height="100%" className={styles.resultSkeleton} />}
      <Image
        src={photo.thumbnailUrl || photo.url}
        alt={`Match ${index + 1}`}
        fill
        sizes="(max-width: 640px) 50vw, 200px"
        className={`${styles.resultImage} ${loaded ? styles.resultImageLoaded : ''}`}
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onClick={() => !disabled && onOpen(index)}
        unoptimized
      />
      <div className={styles.resultBadge}>{Math.round(photo.similarity)}%</div>
      <button
        type="button"
        className={`${styles.resultCheck} ${selected ? styles.resultCheckActive : ''}`}
        onClick={(e) => { e.stopPropagation(); if (!disabled) onToggle(photo.id); }}
        aria-label={selected ? 'Deselect' : 'Select'}
        disabled={disabled}
      >
        {selected && (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
            <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z" />
          </svg>
        )}
      </button>
    </div>
  );
}

const STATUS_LABELS = {
  uploading: 'Uploading images…',
  analyzing: 'Analyzing faces…',
};

export default function EventFaceSearch({ eventId, showToast }) {
  const { results, searching, status, error, searchByFace, clearResults } = useSearch();
  const [expanded, setExpanded] = useState(false);
  const [files, setFiles] = useState([]); // Array of { file, preview, id }
  const [dragOver, setDragOver] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState({ current: 0, total: 0 });
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const inputRef = useRef(null);
  const cameraInputRef = useRef(null);

  const matches = results?.matches || [];
  const total = results?.total || 0;
  const busy = searching || downloading;

  const addFiles = useCallback((newFiles) => {
    const incoming = Array.from(newFiles);
    const errors = [];

    setFiles((prev) => {
      const available = MAX_IMAGES - prev.length;
      if (available <= 0) {
        errors.push(`Maximum ${MAX_IMAGES} images allowed`);
        return prev;
      }

      const toAdd = [];
      for (const f of incoming.slice(0, available)) {
        if (!ACCEPTED_TYPES.includes(f.type)) {
          errors.push(`${f.name}: only JPEG or PNG`);
          continue;
        }
        if (f.size > MAX_FILE_SIZE) {
          errors.push(`${f.name}: must be under 5 MB`);
          continue;
        }
        toAdd.push({
          file: f,
          preview: URL.createObjectURL(f),
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        });
      }
      if (incoming.length > available) {
        errors.push(`Only ${available} more image${available !== 1 ? 's' : ''} can be added`);
      }

      if (errors.length > 0) {
        // Defer toast to avoid setState during render
        setTimeout(() => showToast?.({ type: 'error', message: errors[0] }), 0);
      }

      return [...prev, ...toAdd];
    });
  }, [showToast]);

  const removeFile = useCallback((id) => {
    setFiles((prev) => {
      const entry = prev.find((f) => f.id === id);
      if (entry) URL.revokeObjectURL(entry.preview);
      return prev.filter((f) => f.id !== id);
    });
  }, []);

  const handleInputChange = (e) => {
    if (e.target.files?.length) addFiles(e.target.files);
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleCameraInputChange = (e) => {
    if (e.target.files?.length) addFiles(e.target.files);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    if (busy) return;
    if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
  };

  const handleSearch = async () => {
    if (files.length === 0) return;
    setSelectedIds(new Set());
    await searchByFace(files.map((f) => f.file), { eventId });
  };

  const handleReset = () => {
    clearResults();
    files.forEach((f) => URL.revokeObjectURL(f.preview));
    setFiles([]);
    setSelectedIds(new Set());
    setDownloadProgress({ current: 0, total: 0 });
  };

  const handleClose = () => {
    if (busy) return;
    handleReset();
    setExpanded(false);
  };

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
    setDownloading(true);
    const selected = matches.filter((m) => selectedIds.has(m.id));
    const totalCount = selected.length;
    setDownloadProgress({ current: 0, total: totalCount });

    try {
      const result = await downloadPhotos(selected, {
        label,
        onProgress: ({ phase, current, total: t }) => {
          setDownloadProgress({ current, total: t, phase });
        },
      });

      showToast?.({
        type: result.failed === 0 ? 'success' : 'warning',
        message: totalCount === 1
          ? 'Photo downloaded'
          : result.failed === 0
            ? `Downloaded ${result.success} photos`
            : `Downloaded ${result.success} of ${totalCount} photos`,
      });
    } catch {
      showToast?.({ type: 'error', message: 'Download failed. Please try again.' });
    } finally {
      setDownloading(false);
      setDownloadProgress({ current: 0, total: 0 });
    }
  }, [selectedIds, matches, showToast]);

  // Collapsed prompt
  if (!expanded) {
    return (
      <button
        type="button"
        className={styles.trigger}
        onClick={() => setExpanded(true)}
      >
        <div className={styles.triggerIcon}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
          </svg>
        </div>
        <div className={styles.triggerText}>
          <span className={styles.triggerTitle}>Find a Person</span>
          <span className={styles.triggerHint}>Upload face photos to find matching photos in this event</span>
        </div>
        <svg className={styles.triggerArrow} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
      </button>
    );
  }

  const downloadPct = downloadProgress.total > 0
    ? Math.round((downloadProgress.current / downloadProgress.total) * 100)
    : 0;

  return (
    <div className={`${styles.panel} ${busy ? styles.panelBusy : ''}`}>
      {/* Header */}
      <div className={styles.panelHeader}>
        <div className={styles.panelHeaderLeft}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
          </svg>
          <span className={styles.panelTitle}>Find a Person</span>
        </div>
        <button
          type="button"
          className={styles.closeBtn}
          onClick={handleClose}
          aria-label="Close search"
          disabled={busy}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Upload area — only show when no results and not searching */}
      {!results && !searching && (
        <div className={styles.uploadSection}>
          <p className={styles.uploadHint}>
            Upload up to {MAX_IMAGES} photos of the same person for better accuracy
          </p>

          {/* Preview grid of uploaded files */}
          {files.length > 0 && (
            <div className={styles.previewGrid}>
              {files.map((entry) => (
                <div key={entry.id} className={styles.previewItem}>
                  <img src={entry.preview} alt="Reference" className={styles.previewImg} />
                  <button
                    type="button"
                    className={styles.previewRemove}
                    onClick={() => removeFile(entry.id)}
                    aria-label="Remove image"
                  >
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                      <path strokeLinecap="round" d="M18 6L6 18M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              ))}
              {files.length < MAX_IMAGES && (
                <button
                  type="button"
                  className={styles.previewAddBtn}
                  onClick={() => inputRef.current?.click()}
                  aria-label="Add more photos"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" d="M12 5v14M5 12h14" />
                  </svg>
                </button>
              )}
            </div>
          )}

          {/* Dropzone — show when no files yet */}
          {files.length === 0 && (
            <div
              className={`${styles.dropzone} ${dragOver ? styles.dropzoneActive : ''}`}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onClick={() => inputRef.current?.click()}
              role="button"
              tabIndex={0}
            >
              <svg className={styles.dropzoneIcon} width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 16.5V9.75m0 0l3 3m-3-3l-3 3M6.75 19.5a4.5 4.5 0 01-1.41-8.775 5.25 5.25 0 0110.233-2.33 3 3 0 013.758 3.848A3.752 3.752 0 0118 19.5H6.75z" />
              </svg>
              <span className={styles.dropzoneLabel}>Drop face photos here or click to browse</span>
              <span className={styles.dropzoneSub}>JPEG or PNG, max 5 MB each &middot; Up to {MAX_IMAGES} images</span>
            </div>
          )}

          {/* Mobile-only: take a selfie with the front camera */}
          {files.length < MAX_IMAGES && (
            <button
              type="button"
              className={styles.cameraBtn}
              onClick={() => cameraInputRef.current?.click()}
              disabled={busy}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z" />
              </svg>
              Take a selfie
            </button>
          )}

          {/* Action buttons */}
          {files.length > 0 && (
            <div className={styles.uploadActions}>
              <Button variant="primary" size="md" onClick={handleSearch}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                Search with {files.length} image{files.length !== 1 ? 's' : ''}
              </Button>
              <Button variant="ghost" size="md" onClick={handleReset}>Clear all</Button>
            </div>
          )}

          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png"
            multiple
            className={styles.hiddenInput}
            onChange={handleInputChange}
          />

          <input
            ref={cameraInputRef}
            type="file"
            accept="image/jpeg,image/png"
            capture="user"
            className={styles.hiddenInput}
            onChange={handleCameraInputChange}
          />
        </div>
      )}

      {/* Searching state with phase labels */}
      {searching && (
        <div className={styles.searchingState}>
          <div className={styles.searchingSpinner} />
          <div className={styles.searchingInfo}>
            <span className={styles.searchingText}>
              {STATUS_LABELS[status] || 'Searching faces in this event…'}
            </span>
            <span className={styles.searchingSub}>
              {files.length > 1 ? `Analyzing ${files.length} reference images…` : 'This may take a few seconds'}
            </span>
          </div>
        </div>
      )}

      {/* Error */}
      {error && !searching && (
        <div className={styles.errorState}>
          <span>{error}</span>
          <Button variant="outline" size="sm" onClick={handleReset}>Try again</Button>
        </div>
      )}

      {/* Download progress overlay */}
      {downloading && (
        <div className={styles.downloadOverlay}>
          <div className={styles.downloadContent}>
            <div className={styles.downloadSpinner} />
            <span className={styles.downloadLabel}>
              {downloadProgress.phase === 'preparing'
                ? 'Preparing download…'
                : downloadProgress.current < downloadProgress.total
                  ? `Starting downloads… ${downloadProgress.current} of ${downloadProgress.total}`
                  : 'Downloads started!'}
            </span>
            <div className={styles.progressTrack}>
              <div
                className={styles.progressFill}
                style={{ width: `${downloadProgress.total > 0 ? Math.round(((downloadProgress.current + (downloadProgress.current < downloadProgress.total ? 0.5 : 0)) / downloadProgress.total) * 100) : 0}%` }}
              />
            </div>
            <span className={styles.downloadPct}>{downloadPct}%</span>
          </div>
        </div>
      )}

      {/* Results */}
      {results && !searching && (
        <div className={styles.resultsSection}>
          {total === 0 ? (
            <div className={styles.noResults}>
              <p className={styles.noResultsText}>No matching photos found in this event.</p>
              <Button variant="outline" size="sm" onClick={handleReset}>Try other photos</Button>
            </div>
          ) : (
            <>
              <div className={styles.resultsBar}>
                <span className={styles.resultsCount}>
                  {total} match{total !== 1 ? 'es' : ''}
                </span>
                <div className={styles.resultsActions}>
                  <button
                    type="button"
                    className={styles.selectAllBtn}
                    onClick={toggleSelectAll}
                    disabled={downloading}
                  >
                    {selectedIds.size === matches.length ? 'Deselect all' : 'Select all'}
                  </button>
                  {selectedIds.size > 0 && (
                    <Button variant="primary" size="sm" onClick={handleDownloadClick} loading={downloading} disabled={downloading}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                      </svg>
                      Download ({selectedIds.size})
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={handleReset} disabled={downloading}>New search</Button>
                </div>
              </div>
              <div className={styles.resultsGrid}>
                {matches.map((photo, index) => (
                  <ResultThumbnail
                    key={photo.id}
                    photo={photo}
                    index={index}
                    selected={selectedIds.has(photo.id)}
                    onToggle={toggleSelect}
                    onOpen={setLightboxIndex}
                    disabled={downloading}
                  />
                ))}
              </div>

              <PhotoLightbox
                photos={matches}
                initialIndex={lightboxIndex ?? 0}
                isOpen={lightboxIndex !== null && !downloading}
                onClose={() => setLightboxIndex(null)}
                totalCount={total}
              />
            </>
          )}
        </div>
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
