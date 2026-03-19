'use client';

import { memo, useState } from 'react';
import { Skeleton } from '@/components/ui';
import styles from './PhotoCard.module.css';

function PhotoCard({ photo, index, onClick, selected, onSelect, showBadge }) {
  const [loaded, setLoaded] = useState(false);

  return (
    <div
      className={`${styles.card} ${selected ? styles.cardSelected : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => onClick?.(index)}
      onKeyDown={(e) => e.key === 'Enter' && onClick?.(index)}
      aria-label={`Photo ${index + 1}`}
    >
      {!loaded && <Skeleton height="100%" className={styles.skeleton} />}
      <img
        src={photo.thumbnailUrl || photo.url}
        alt={`Photo ${index + 1}`}
        className={`${styles.image} ${loaded ? styles.imageLoaded : ''}`}
        loading="lazy"
        onLoad={() => setLoaded(true)}
      />
      {showBadge && photo.processing_status === 'pending' && (
        <span className={`${styles.badge} ${styles.badgePending}`}>Processing</span>
      )}
      {showBadge && photo.processing_status === 'failed' && (
        <span className={`${styles.badge} ${styles.badgeFailed}`}>Failed</span>
      )}
      {onSelect && (
        <button
          type="button"
          className={`${styles.selectBtn} ${selected ? styles.selectBtnActive : ''}`}
          onClick={(e) => { e.stopPropagation(); onSelect(photo.id); }}
          aria-label={selected ? 'Deselect' : 'Select'}
        >
          {selected && (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z" />
            </svg>
          )}
        </button>
      )}
    </div>
  );
}

// Memoize to prevent re-renders when parent state changes but this card's props haven't.
// Avoids O(n) re-renders when any single photo in a 1000-photo grid is selected/deselected.
export default memo(PhotoCard, (prev, next) =>
  prev.photo.id === next.photo.id &&
  prev.selected === next.selected &&
  prev.index === next.index &&
  prev.showBadge === next.showBadge
);
