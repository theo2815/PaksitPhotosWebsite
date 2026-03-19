'use client';

import { useState, useCallback, useMemo } from 'react';
import { Modal, Input, Button } from '@/components/ui';
import { buildPhotoFilename } from '@/lib/utils/filenameUtils';
import styles from './DownloadModal.module.css';

/**
 * Modal that lets users enter a custom filename prefix before downloading.
 *
 * @param {boolean}  isOpen    - Whether the modal is visible
 * @param {Function} onClose   - Called when user cancels
 * @param {Function} onConfirm - Called with { label } when user confirms download
 * @param {Array}    photos    - Photos to download (used for preview)
 * @param {boolean}  loading   - Whether a download is in progress
 */
export default function DownloadModal({ isOpen, onClose, onConfirm, photos = [], loading = false }) {
  const [label, setLabel] = useState('');

  const handleConfirm = useCallback(() => {
    onConfirm({ label: label.trim() || null });
    setLabel('');
  }, [label, onConfirm]);

  const handleClose = useCallback(() => {
    setLabel('');
    onClose();
  }, [onClose]);

  const handleKeyDown = useCallback((e) => {
    if (e.key === 'Enter' && !loading) {
      handleConfirm();
    }
  }, [handleConfirm, loading]);

  // Show preview filenames for first few photos
  const previewNames = useMemo(() => {
    if (!photos.length) return [];
    return photos.slice(0, 3).map((p) => {
      const key = p.s3_key || p.s3Key || '';
      return buildPhotoFilename(key, '', null, label.trim() || null);
    });
  }, [photos, label]);

  const count = photos.length;

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Download Photos" size="sm">
      <div className={styles.content}>
        <p className={styles.description}>
          {count === 1
            ? 'Enter a custom name prefix for the downloaded file, or leave blank for the default.'
            : `Enter a custom name prefix for ${count} files, or leave blank for the default.`}
        </p>

        <Input
          label="Filename prefix"
          placeholder="e.g. John Doe"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={loading}
          autoFocus
        />

        {previewNames.length > 0 && (
          <div className={styles.preview}>
            <span className={styles.previewLabel}>Preview:</span>
            {previewNames.map((name, i) => (
              <code key={i} className={styles.previewFile}>{name}</code>
            ))}
            {count > 3 && (
              <span className={styles.previewMore}>…and {count - 3} more</span>
            )}
          </div>
        )}

        <div className={styles.actions}>
          <Button variant="outline" size="md" onClick={handleClose} disabled={loading}>
            Cancel
          </Button>
          <Button variant="primary" size="md" onClick={handleConfirm} loading={loading} disabled={loading}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            Download{count > 1 ? ` ${count} photos` : ''}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
