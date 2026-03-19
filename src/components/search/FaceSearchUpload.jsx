'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { Button } from '@/components/ui';
import styles from './FaceSearchUpload.module.css';

const ACCEPTED_TYPES = ['image/jpeg', 'image/png'];
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB
const MAX_IMAGES = 5;

export default function FaceSearchUpload({ onSearch, searching = false, status, events = [], disabled = false }) {
  const [files, setFiles] = useState([]); // [{file, preview, id}]
  const [eventId, setEventId] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState(null);
  const fileInputRef = useRef(null);

  const busy = searching || disabled;

  // Revoke all Object URLs on unmount to prevent memory leaks
  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(() => {
    return () => {
      filesRef.current.forEach((f) => URL.revokeObjectURL(f.preview));
    };
  }, []);

  const addFiles = useCallback((incoming) => {
    const list = Array.from(incoming);
    let err = null;
    const valid = [];
    for (const f of list) {
      if (!ACCEPTED_TYPES.includes(f.type)) { err = 'Only JPEG and PNG images are supported'; continue; }
      if (f.size > MAX_FILE_SIZE) { err = 'Each image must be under 5MB'; continue; }
      valid.push(f);
    }
    setError(err);
    if (valid.length === 0) return;

    setFiles((prev) => {
      const slots = MAX_IMAGES - prev.length;
      const toAdd = valid.slice(0, slots).map((f) => ({
        file: f,
        preview: URL.createObjectURL(f),
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      }));
      return [...prev, ...toAdd];
    });
  }, []);

  const removeFile = useCallback((id) => {
    setFiles((prev) => {
      const item = prev.find((f) => f.id === id);
      if (item) URL.revokeObjectURL(item.preview);
      return prev.filter((f) => f.id !== id);
    });
    setError(null);
  }, []);

  const handleFileInput = (e) => {
    const selected = e.target.files;
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (selected?.length) addFiles(selected);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!busy) setDragActive(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (busy) return;
    const dropped = e.dataTransfer.files;
    if (dropped?.length) addFiles(dropped);
  };

  const handleSearch = () => {
    if (files.length === 0 || searching) return;
    onSearch?.(files.map((f) => f.file), { eventId: eventId || undefined });
  };

  const handleClear = () => {
    files.forEach((f) => URL.revokeObjectURL(f.preview));
    setFiles([]);
    setError(null);
  };

  const STATUS_LABELS = {
    uploading: 'Uploading images\u2026',
    analyzing: 'Analyzing faces\u2026',
  };

  return (
    <div className={styles.container}>
      <div className={styles.uploadSection}>
        <h3 className={styles.sectionTitle}>Reference Photos</h3>
        <p className={styles.sectionDescription}>
          Upload up to {MAX_IMAGES} clear photos of the same person for better accuracy
        </p>

        {files.length === 0 ? (
          <div
            className={`${styles.dropzone} ${dragActive ? styles.dropzoneActive : ''}`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={() => !busy && fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && fileInputRef.current?.click()}
          >
            <div className={styles.dropzoneIcon}>
              <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
              </svg>
            </div>
            <span className={styles.dropzoneText}>Drop photos here or click to browse</span>
            <span className={styles.dropzoneHint}>JPEG or PNG, max 5MB each &middot; up to {MAX_IMAGES} photos</span>
          </div>
        ) : (
          <div className={styles.previewArea}>
            <div className={styles.previewGrid}>
              {files.map((f) => (
                <div key={f.id} className={styles.previewItem}>
                  <img src={f.preview} alt="Reference" className={styles.previewImg} />
                  <button
                    type="button"
                    className={styles.previewRemove}
                    onClick={() => removeFile(f.id)}
                    disabled={searching}
                    aria-label="Remove photo"
                  >
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                      <path strokeLinecap="round" d="M18 6L6 18M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              ))}
              {files.length < MAX_IMAGES && !searching && (
                <button
                  type="button"
                  className={styles.previewAddBtn}
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Add more photos"
                >
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" d="M12 5v14M5 12h14" />
                  </svg>
                </button>
              )}
            </div>
            {!searching && (
              <button type="button" className={styles.clearAllBtn} onClick={handleClear}>
                Clear all
              </button>
            )}
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png"
          multiple
          className={styles.fileInput}
          onChange={handleFileInput}
        />

        {error && <p className={styles.error}>{error}</p>}
      </div>

      <div className={styles.optionsSection}>
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel} htmlFor="event-select">Search within event</label>
          <select
            id="event-select"
            className={styles.select}
            value={eventId}
            onChange={(e) => setEventId(e.target.value)}
            disabled={searching}
          >
            <option value="">All events</option>
            {events.map((evt) => (
              <option key={evt.id} value={evt.id}>{evt.name}</option>
            ))}
          </select>
        </div>

        <Button
          variant="primary"
          size="lg"
          fullWidth
          onClick={handleSearch}
          disabled={files.length === 0 || busy}
          loading={searching}
        >
          {searching && status ? STATUS_LABELS[status] || 'Searching\u2026' : (
            <>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              Search Faces
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
