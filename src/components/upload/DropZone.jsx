'use client';

import { useState, useRef, useCallback } from 'react';
import styles from './DropZone.module.css';
import Button from '../ui/Button';

export default function DropZone({
  onFiles,
  accept = 'image/*',
  multiple = true,
  maxSize = 10 * 1024 * 1024, // 10MB default
  disabled = false,
}) {
  const [isDragOver, setIsDragOver] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  const validateAndProcessFiles = useCallback((fileList) => {
    setError('');
    const files = Array.from(fileList);
    
    if (files.length === 0) return;
    if (!multiple && files.length > 1) {
      setError('Please select only one file.');
      return;
    }

    const validFiles = [];
    const invalidFiles = [];

    files.forEach((file) => {
      // Basic mime type check (works for image/*)
      const isAcceptedType = accept.includes('/*')
        ? file.type.startsWith(accept.replace('/*', ''))
        : accept.split(',').includes(file.type);

      if (!isAcceptedType) {
        invalidFiles.push(`${file.name} (invalid type)`);
      } else if (file.size > maxSize) {
        invalidFiles.push(`${file.name} (too large, max ${Math.round(maxSize / 1024 / 1024)}MB)`);
      } else {
        validFiles.push(file);
      }
    });

    if (invalidFiles.length > 0) {
      setError(`Some files were rejected: ${invalidFiles.join(', ')}`);
    }

    if (validFiles.length > 0 && onFiles) {
      onFiles(validFiles);
    }
  }, [accept, multiple, maxSize, onFiles]);

  const handleDragOver = (e) => {
    e.preventDefault();
    if (!disabled) setIsDragOver(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragOver(false);
    if (!disabled && e.dataTransfer.files) {
      validateAndProcessFiles(e.dataTransfer.files);
    }
  };

  const handleChange = (e) => {
    if (e.target.files) {
      validateAndProcessFiles(e.target.files);
      // Reset input so selecting the same file again triggers change event
      e.target.value = '';
    }
  };

  return (
    <div className={styles.wrapper}>
      <div
        className={`${styles.dropzone} ${isDragOver ? styles.dragOver : ''} ${disabled ? styles.disabled : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => !disabled && inputRef.current?.click()}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          onChange={handleChange}
          disabled={disabled}
          className={styles.hiddenInput}
        />
        <div className={styles.content}>
          <svg className={styles.icon} viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
          </svg>
          <div className={styles.textContainer}>
            <p className={styles.title}>
              <span className={styles.link}>Click to upload</span> or drag and drop
            </p>
            <p className={styles.subtitle}>
              {accept.replace('/*', 's').toUpperCase()} up to {Math.round(maxSize / 1024 / 1024)}MB
            </p>
          </div>
        </div>
      </div>
      {error && <p className={styles.error}>{error}</p>}
    </div>
  );
}
