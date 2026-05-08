'use client';

import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEvents } from '@/hooks/useEvents';
import { useToast } from '@/hooks/useToast';
import { uploadBatch } from '@/services/uploadService';
import { Button } from '@/components/ui';
import { DropZone, UploadProgress } from '@/components/upload';
import styles from './page.module.css';

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const UPLOAD_STATES = {
  IDLE: 'idle',
  HASHING: 'hashing',
  UPLOADING: 'uploading',
  ERROR: 'error',
};

export default function UploadPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { events, loading: eventsLoading } = useEvents();
  const { showToast } = useToast();

  const eventParam = searchParams.get('event');
  const isEventLocked = Boolean(eventParam);

  const [selectedEventId, setSelectedEventId] = useState(eventParam || '');
  const [files, setFiles] = useState([]);
  const [fileProgress, setFileProgress] = useState({});
  const [fileStatuses, setFileStatuses] = useState({});
  const [uploadState, setUploadState] = useState(UPLOAD_STATES.IDLE);
  const [duplicateNames, setDuplicateNames] = useState([]);
  const [hashProgress, setHashProgress] = useState({ done: 0, total: 0 });
  const [checkDuplicates, setCheckDuplicates] = useState(false);

  const abortControllerRef = useRef(null);

  useEffect(() => {
    if (eventParam) setSelectedEventId(eventParam);
  }, [eventParam]);

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId),
    [events, selectedEventId]
  );

  // Default duplicate-check ON when the event already has photos (top-up
  // upload — overlap likely), OFF for a fresh event (overlap impossible).
  // Re-runs only when the selected event changes, so manual toggles persist
  // until the user switches events.
  useEffect(() => {
    if (selectedEvent) {
      setCheckDuplicates((selectedEvent.photo_count || 0) > 0);
    }
  }, [selectedEvent?.id, selectedEvent?.photo_count]);

  const handleFiles = useCallback((newFiles) => {
    setFiles((prev) => [...prev, ...newFiles]);
  }, []);

  const removeFile = useCallback((index) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const clearFiles = useCallback(() => {
    setFiles([]);
    setFileProgress({});
    setFileStatuses({});
    setDuplicateNames([]);
    setHashProgress({ done: 0, total: 0 });
  }, []);

  const completedCount = Object.values(fileStatuses).filter((s) => s === 'done').length;
  const overallPercent = files.length > 0
    ? (Object.values(fileProgress).reduce((sum, p) => sum + p, 0) / files.length) * 100
    : 0;

  const handleUpload = async () => {
    if (!selectedEventId || files.length === 0) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;

    // Skip the HASHING state entirely when duplicate checking is off — uploads start immediately
    setUploadState(checkDuplicates ? UPLOAD_STATES.HASHING : UPLOAD_STATES.UPLOADING);
    setFileProgress({});
    setFileStatuses({});
    setDuplicateNames([]);
    if (checkDuplicates) setHashProgress({ done: 0, total: files.length });

    try {
      const { uploaded, failed, duplicates } = await uploadBatch(selectedEventId, files, {
        concurrency: 20,
        checkDuplicates,
        signal: controller.signal,
        onHashProgress: checkDuplicates
          ? (done, total) => {
              setHashProgress({ done, total });
              if (done === total) setUploadState(UPLOAD_STATES.UPLOADING);
            }
          : undefined,
        onDuplicatesFound: (names) => {
          setDuplicateNames(names);
          // Mark duplicates in file statuses
          names.forEach((name) => {
            const idx = files.findIndex((f) => f.name === name);
            if (idx !== -1) {
              setFileStatuses((prev) => ({ ...prev, [idx]: 'duplicate' }));
              setFileProgress((prev) => ({ ...prev, [idx]: 1 }));
            }
          });
        },
        onFileProgress: (idx, progress) => {
          setFileProgress((prev) => ({ ...prev, [idx]: progress }));
        },
        onFileComplete: (idx) => {
          setFileStatuses((prev) => ({ ...prev, [idx]: 'done' }));
          setFileProgress((prev) => ({ ...prev, [idx]: 1 }));
        },
        onFileFailed: (idx) => {
          setFileStatuses((prev) => ({ ...prev, [idx]: 'failed' }));
        },
      });

      if (uploaded.length === 0 && duplicates.length === 0) {
        setUploadState(UPLOAD_STATES.ERROR);
        showToast({ type: 'error', message: 'All uploads failed' });
        return;
      }

      const parts = [];
      if (uploaded.length > 0) parts.push(`${uploaded.length} uploaded`);
      if (duplicates.length > 0) parts.push(`${duplicates.length} duplicate${duplicates.length !== 1 ? 's' : ''} skipped`);
      if (failed.length > 0) parts.push(`${failed.length} failed`);
      const msg = parts.join(', ') + '. Processing in background.';
      showToast({ type: duplicates.length > 0 && uploaded.length > 0 ? 'success' : uploaded.length > 0 ? 'success' : 'info', message: msg });

      // Navigate to event page — processing happens async via AWS Lambda
      router.push(`/events/${selectedEventId}`);
    } catch (error) {
      if (error.message === 'Upload cancelled') {
        setUploadState(UPLOAD_STATES.IDLE);
        showToast({ type: 'info', message: 'Upload cancelled' });
      } else {
        setUploadState(UPLOAD_STATES.ERROR);
        showToast({ type: 'error', message: error.message || 'Upload failed' });
      }
    }
  };

  const handleCancel = () => {
    abortControllerRef.current?.abort();
    setUploadState(UPLOAD_STATES.IDLE);
  };

  const handleReset = () => {
    setUploadState(UPLOAD_STATES.IDLE);
    setFiles([]);
    setFileProgress({});
    setFileStatuses({});
    setDuplicateNames([]);
    setHashProgress({ done: 0, total: 0 });
  };

  const handleGoBack = () => router.push(eventParam ? `/events/${eventParam}` : '/events');

  return (
    <div className={styles.container}>
      <button type="button" className={styles.backLink} onClick={handleGoBack}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M19 12H5M12 19l-7-7 7-7" />
        </svg>
        Back
      </button>

      <div className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Upload Photos</h1>
        <p className={styles.pageDescription}>
          Upload marathon event photos in bulk. Photos will be processed by AI for face detection.
        </p>
      </div>

      {isEventLocked ? (
        selectedEvent && (
          <div className={styles.eventContext}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            Uploading to <span className={styles.eventContextName}>{selectedEvent.name}</span>
          </div>
        )
      ) : (
        <div className={styles.eventSelector}>
          <label className={styles.selectorLabel}>Select Event</label>
          <div className={styles.selectWrapper}>
            <select
              className={styles.select}
              value={selectedEventId}
              onChange={(e) => setSelectedEventId(e.target.value)}
              disabled={uploadState === UPLOAD_STATES.UPLOADING || uploadState === UPLOAD_STATES.HASHING || eventsLoading}
            >
              <option value="">
                {eventsLoading ? 'Loading events...' : '-- Choose an event --'}
              </option>
              {events.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.name} {event.date ? `(${event.date})` : ''}
                </option>
              ))}
            </select>
            <div className={styles.selectIcon}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </div>
          </div>
        </div>
      )}

      {selectedEventId && (
        <div className={styles.uploadArea}>
          {uploadState === UPLOAD_STATES.IDLE && (
            <>
              <DropZone
                onFiles={handleFiles}
                accept="image/*"
                multiple
                maxSize={25 * 1024 * 1024}
                disabled={!selectedEventId}
              />
              {files.length > 0 && (
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 8, fontSize: 14, color: 'var(--text-secondary, #6b7280)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={checkDuplicates}
                    onChange={(e) => setCheckDuplicates(e.target.checked)}
                    style={{ width: 16, height: 16, cursor: 'pointer', marginTop: 2, flexShrink: 0 }}
                  />
                  <span>
                    Check for duplicates before upload
                    <span style={{ display: 'block', fontSize: 12, marginTop: 2 }}>
                      {(selectedEvent?.photo_count || 0) > 0
                        ? `Recommended — this event already has ${selectedEvent.photo_count} photo${selectedEvent.photo_count !== 1 ? 's' : ''}. Adds a hashing step before upload but skips files already uploaded.`
                        : 'Off by default for new events. Enable only if you might re-upload the same files; adds a hashing step before upload.'}
                    </span>
                  </span>
                </label>
              )}
            </>
          )}

          {uploadState === UPLOAD_STATES.HASHING && (
            <div className={styles.hashingBanner}>
              <div className={styles.hashingIcon}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                </svg>
              </div>
              <div className={styles.hashingContent}>
                <span className={styles.hashingText}>
                  Checking for duplicates... {hashProgress.done} / {hashProgress.total}
                </span>
                <div className={styles.overallTrack}>
                  <div
                    className={styles.overallBar}
                    style={{ width: `${hashProgress.total > 0 ? (hashProgress.done / hashProgress.total) * 100 : 0}%` }}
                  />
                </div>
              </div>
            </div>
          )}

          {duplicateNames.length > 0 && (
            <div className={styles.duplicateBanner}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
              <span>
                {duplicateNames.length} duplicate{duplicateNames.length !== 1 ? 's' : ''} already exist{duplicateNames.length === 1 ? 's' : ''} in this event and {duplicateNames.length === 1 ? 'was' : 'were'} skipped.
              </span>
            </div>
          )}

          {files.length > 0 && (
            <div className={styles.queueSection}>
              <div className={styles.queueHeader}>
                <h3 className={styles.queueTitle}>
                  {uploadState === UPLOAD_STATES.HASHING
                    ? 'Checking for Duplicates'
                    : uploadState === UPLOAD_STATES.UPLOADING
                      ? 'Uploading'
                      : 'Selected Files'}
                </h3>
                <span className={styles.queueStats}>
                  {uploadState === UPLOAD_STATES.HASHING
                    ? `${hashProgress.done} of ${hashProgress.total} checked`
                    : uploadState === UPLOAD_STATES.UPLOADING
                      ? `${completedCount} of ${files.length} uploaded`
                      : `${files.length} file${files.length !== 1 ? 's' : ''} (${formatFileSize(files.reduce((s, f) => s + f.size, 0))})`
                  }
                </span>
              </div>

              {uploadState === UPLOAD_STATES.UPLOADING && (
                <div className={styles.overallProgress}>
                  <div className={styles.overallLabel}>
                    <span>Overall Progress</span>
                    <span>{Math.round(overallPercent)}%</span>
                  </div>
                  <div className={styles.overallTrack}>
                    <div
                      className={styles.overallBar}
                      style={{ width: `${overallPercent}%` }}
                    />
                  </div>
                </div>
              )}

              <div className={styles.fileList}>
                {files.map((file, idx) => (
                  <div key={`${file.name}-${idx}`} className={styles.fileItem}>
                    <span className={styles.fileName}>{file.name}</span>
                    <span className={styles.fileSize}>{formatFileSize(file.size)}</span>

                    {uploadState === UPLOAD_STATES.UPLOADING && (
                      <div className={styles.fileProgress}>
                        <UploadProgress value={(fileProgress[idx] || 0) * 100} />
                      </div>
                    )}

                    <div className={styles.fileStatus}>
                      {fileStatuses[idx] === 'done' && (
                        <span className={styles.statusDone}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                          </svg>
                        </span>
                      )}
                      {fileStatuses[idx] === 'failed' && (
                        <span className={styles.statusFailed}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                            <path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </span>
                      )}
                      {fileStatuses[idx] === 'duplicate' && (
                        <span className={styles.statusDuplicate} title="Duplicate — already in this event">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01" />
                            <circle cx="12" cy="12" r="10" />
                          </svg>
                        </span>
                      )}
                      {uploadState === UPLOAD_STATES.IDLE && !fileStatuses[idx] && (
                        <button
                          className={styles.statusPending}
                          onClick={() => removeFile(idx)}
                          aria-label="Remove file"
                          style={{ cursor: 'pointer', background: 'none', border: 'none', color: 'inherit', padding: 0 }}
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className={styles.actions}>
                {uploadState === UPLOAD_STATES.IDLE && (
                  <>
                    <Button
                      variant="primary"
                      size="md"
                      onClick={handleUpload}
                      disabled={files.length === 0 || !selectedEventId}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                      </svg>
                      Upload {files.length} Photo{files.length !== 1 ? 's' : ''}
                    </Button>
                    <Button variant="outline" size="md" onClick={clearFiles}>
                      Clear All
                    </Button>
                  </>
                )}

                {(uploadState === UPLOAD_STATES.HASHING || uploadState === UPLOAD_STATES.UPLOADING) && (
                  <Button variant="danger" size="md" onClick={handleCancel}>
                    Cancel Upload
                  </Button>
                )}

                {uploadState === UPLOAD_STATES.ERROR && (
                  <>
                    <Button variant="primary" size="md" onClick={handleUpload}>
                      Retry Upload
                    </Button>
                    <Button variant="outline" size="md" onClick={handleReset}>
                      Start Over
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
