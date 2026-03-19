'use client';

import Link from 'next/link';
import { formatDateShort } from '@/lib/utils/formatters';
import styles from './EventCard.module.css';

export default function EventCard({ event, onDelete, style }) {
  const { id, name, date, location, description, photo_count, cover_url, cover_thumb_url } = event;

  const handleDelete = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onDelete?.(event);
  };

  return (
    <Link href={`/events/${id}`} className={styles.link} style={style}>
      <div className={styles.card}>
        <div className={styles.coverArea}>
          {(cover_thumb_url || cover_url) ? (
            <img
              src={cover_thumb_url || cover_url}
              alt={name}
              className={styles.coverImage}
              loading="lazy"
            />
          ) : (
            <div className={styles.coverPlaceholder}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              <span className={styles.placeholderText}>No cover image</span>
            </div>
          )}
          {(photo_count != null && photo_count > 0) && (
            <span className={styles.photoCount}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              {photo_count.toLocaleString()}
            </span>
          )}
        </div>

        <div className={styles.info}>
          <h3 className={styles.title}>{name}</h3>

          <div className={styles.meta}>
            {date && (
              <span className={styles.metaItem}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
                {formatDateShort(date)}
              </span>
            )}
            {location && (
              <span className={styles.metaItem}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                {location}
              </span>
            )}
          </div>

          {description && (
            <p className={styles.description}>{description}</p>
          )}
        </div>

        <div className={styles.footer}>
          <span className={styles.openGallery}>
            Open Gallery
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </span>
          <button
            className={styles.deleteBtn}
            onClick={handleDelete}
            aria-label="Delete event"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
          </button>
        </div>
      </div>
    </Link>
  );
}
