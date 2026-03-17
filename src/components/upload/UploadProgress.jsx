'use client';

import styles from './UploadProgress.module.css';

export default function UploadProgress({ value = 0, label, status }) {
  const percentage = Math.min(Math.max(0, value), 100);
  
  return (
    <div className={styles.wrapper}>
      <div className={styles.header}>
        <span className={styles.label}>{label || 'Uploading...'}</span>
        <span className={styles.percentage}>{Math.round(percentage)}%</span>
      </div>
      <div className={styles.progressTrack}>
        <div 
          className={`${styles.progressBar} ${status === 'error' ? styles.error : ''}`}
          style={{ width: `${percentage}%` }}
        />
      </div>
      {status === 'error' && <p className={styles.errorText}>Upload failed</p>}
    </div>
  );
}
