'use client';

import { useState, useEffect, useCallback, useRef, use } from 'react';
import { useRouter } from 'next/navigation';
import { eventService } from '@/services/eventService';
import { API_ROUTES } from '@/constants/apiRoutes';
import { useToast } from '@/hooks/useToast';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { Button, Skeleton, EmptyState, Modal, ConfirmDialog } from '@/components/ui';
import { EventForm } from '@/components/events';
import { PhotoLightbox } from '@/components/gallery';
import EventFaceSearch from '@/components/search/EventFaceSearch';
import { formatDate } from '@/lib/utils/formatters';
import styles from './page.module.css';

const PHOTOS_PER_PAGE = 50;
const ACCEPTED_COVER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function PhotoThumbnail({ photo, event, index, onOpen }) {
  const [loaded, setLoaded] = useState(false);

  return (
    <div
      className={styles.photoItem}
      onClick={() => onOpen(index)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && onOpen(index)}
      aria-label={`View photo ${index + 1}`}
    >
      {!loaded && (
        <Skeleton
          height="100%"
          className={styles.photoSkeleton}
        />
      )}
      <img
        src={photo.thumbnailUrl || photo.url}
        alt={`Photo from ${event.name}`}
        className={`${styles.photoImage} ${loaded ? styles.photoImageLoaded : ''}`}
        loading="lazy"
        onLoad={() => setLoaded(true)}
      />
      {photo.processing_status === 'pending' && (
        <span className={`${styles.photoBadge} ${styles.badgePending}`}>Processing</span>
      )}
      {photo.processing_status === 'failed' && (
        <span className={`${styles.photoBadge} ${styles.badgeFailed}`}>Failed</span>
      )}
    </div>
  );
}

function CoverBanner({ event, onCoverChange, showToast }) {
  const [uploading, setUploading] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const fileInputRef = useRef(null);
  const menuRef = useRef(null);

  // Close menu on outside click
  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [menuOpen]);

  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file || uploading) return;

    if (!ACCEPTED_COVER_TYPES.includes(file.type)) {
      showToast({ type: 'error', message: 'Only JPEG, PNG, or WebP images are allowed' });
      return;
    }

    setUploading(true);
    setMenuOpen(false);
    const { data, error } = await eventService.uploadCoverPhoto(event.id, file);
    setUploading(false);

    if (error) {
      showToast({ type: 'error', message: error.message || 'Failed to upload cover' });
      return;
    }
    onCoverChange(data);
    showToast({ type: 'success', message: 'Cover photo updated' });
  };

  const handleRemove = async () => {
    if (uploading) return;
    setMenuOpen(false);
    setUploading(true);
    const { data, error } = await eventService.removeCoverPhoto(event.id);
    setUploading(false);

    if (error) {
      showToast({ type: 'error', message: error.message || 'Failed to remove cover' });
      return;
    }
    onCoverChange(data);
    showToast({ type: 'success', message: 'Cover photo removed' });
  };

  const hasCover = !!event.cover_url;

  return (
    <div className={`${styles.coverBanner} ${hasCover ? '' : styles.coverBannerEmpty}`}>
      {hasCover && (
        <img
          src={event.cover_url}
          alt={`Cover for ${event.name}`}
          className={styles.coverImage}
          draggable={false}
        />
      )}
      {!hasCover && !uploading && (
        <div className={styles.coverPlaceholder}>
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        </div>
      )}

      {uploading && (
        <div className={styles.coverUploading}>
          <div className={styles.coverSpinner} />
          <span>Uploading...</span>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className={styles.coverFileInput}
        onChange={handleFileSelect}
      />

      {!uploading && (
        <div className={styles.coverActions} ref={menuRef}>
          {hasCover ? (
            <>
              <button
                type="button"
                className={styles.coverBtn}
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="Cover photo options"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                  <circle cx="12" cy="13" r="3" />
                </svg>
                Edit Cover
              </button>
              {menuOpen && (
                <div className={styles.coverMenu}>
                  <button
                    type="button"
                    className={styles.coverMenuItem}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                    </svg>
                    Upload new photo
                  </button>
                  <button
                    type="button"
                    className={`${styles.coverMenuItem} ${styles.coverMenuDanger}`}
                    onClick={handleRemove}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                    Remove cover
                  </button>
                </div>
              )}
            </>
          ) : (
            <button
              type="button"
              className={styles.coverBtn}
              onClick={() => fileInputRef.current?.click()}
              aria-label="Add cover photo"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                <circle cx="12" cy="13" r="3" />
              </svg>
              Add Cover Photo
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function EventDetailPage({ params }) {
  const { eventId } = use(params);
  const router = useRouter();
  const { showToast } = useToast();

  const [event, setEvent] = useState(null);
  const [photos, setPhotos] = useState([]);
  const [photosLoading, setPhotosLoading] = useState(true);
  const [photosLoadingMore, setPhotosLoadingMore] = useState(false);
  const [photosHasMore, setPhotosHasMore] = useState(true);
  const [photosTotalCount, setPhotosTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(null);

  const photosPageRef = useRef(1);
  const fetchingMoreRef = useRef(false);
  const abortRef = useRef(null);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const fetchEvent = useCallback(async () => {
    setLoading(true);
    const { data, error } = await eventService.getEvent(eventId, { signal: abortRef.current?.signal });
    if (error) {
      if (error.name === 'AbortError') return;
      showToast({ type: 'error', message: 'Event not found or failed to load' });
      router.push('/events');
    } else {
      setEvent(data);
    }
    setLoading(false);
  }, [eventId, router, showToast]);

  const fetchPhotos = useCallback(async () => {
    setPhotosLoading(true);
    photosPageRef.current = 1;
    try {
      const response = await fetch(
        `${API_ROUTES.PHOTOS}?eventId=${eventId}&page=1&limit=${PHOTOS_PER_PAGE}`,
        { signal: abortRef.current?.signal }
      );
      const result = await response.json();
      if (response.ok) {
        setPhotos(result.data || []);
        setPhotosTotalCount(result.pagination?.total || 0);
        setPhotosHasMore(
          result.pagination ? result.pagination.page < result.pagination.totalPages : false
        );
      }
    } catch (err) {
      if (err.name !== 'AbortError') console.error('Failed to fetch photos:', err);
    }
    setPhotosLoading(false);
  }, [eventId]);

  const fetchMorePhotos = useCallback(async () => {
    if (fetchingMoreRef.current) return;
    fetchingMoreRef.current = true;
    setPhotosLoadingMore(true);

    const nextPage = photosPageRef.current + 1;
    try {
      const response = await fetch(
        `${API_ROUTES.PHOTOS}?eventId=${eventId}&page=${nextPage}&limit=${PHOTOS_PER_PAGE}`,
        { signal: abortRef.current?.signal }
      );
      const result = await response.json();
      if (response.ok && result.data?.length > 0) {
        photosPageRef.current = nextPage;
        setPhotos((prev) => {
          const existingIds = new Set(prev.map((p) => p.id));
          const newPhotos = result.data.filter((p) => !existingIds.has(p.id));
          return [...prev, ...newPhotos];
        });
        setPhotosHasMore(
          result.pagination ? result.pagination.page < result.pagination.totalPages : false
        );
      } else {
        setPhotosHasMore(false);
      }
    } catch (err) {
      if (err.name !== 'AbortError') console.error('Failed to load more photos:', err);
    }
    fetchingMoreRef.current = false;
    setPhotosLoadingMore(false);
  }, [eventId]);

  const sentinelRef = useInfiniteScroll({
    onLoadMore: fetchMorePhotos,
    hasMore: photosHasMore,
    loading: photosLoadingMore,
  });

  useEffect(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    fetchEvent();
    fetchPhotos();
  }, [fetchEvent, fetchPhotos]);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(`photos-${eventId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'photos',
          filter: `event_id=eq.${eventId}`,
        },
        (payload) => {
          setPhotos((prev) =>
            prev.map((p) =>
              p.id === payload.new.id
                ? {
                    ...p,
                    processing_status: payload.new.processing_status,
                    face_count: payload.new.face_count,
                    thumbnail_url: payload.new.thumbnail_url,
                  }
                : p
            )
          );
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'photos',
          filter: `event_id=eq.${eventId}`,
        },
        (payload) => {
          setPhotos((prev) => {
            if (prev.some((p) => p.id === payload.new.id)) return prev;
            return [...prev, payload.new];
          });
          setPhotosTotalCount((prev) => prev + 1);
        }
      )
      .subscribe();

    return () => supabase.removeChannel(channel);
  }, [eventId]);

  const handleEditSubmit = async (formData) => {
    setIsSubmitting(true);
    const { data, error } = await eventService.updateEvent(eventId, formData);
    setIsSubmitting(false);

    if (error) {
      showToast({ type: 'error', message: error.message });
      return;
    }

    setEvent(data);
    setIsEditOpen(false);
    showToast({ type: 'success', message: 'Event updated successfully' });
  };

  const handleDelete = async () => {
    setIsSubmitting(true);
    const { error } = await eventService.deleteEvent(eventId);
    setIsSubmitting(false);

    if (error) {
      showToast({ type: 'error', message: error.message });
      return;
    }

    showToast({ type: 'success', message: 'Event deleted' });
    router.push('/events');
  };

  if (loading) {
    return (
      <div className={styles.container}>
        <Skeleton width="140px" height="20px" />
        <Skeleton height="0" style={{ aspectRatio: '16/5', borderRadius: 'var(--radius-lg)' }} />
        <div className={styles.headerSection}>
          <div className={styles.eventInfo}>
            <Skeleton width="280px" height="32px" />
            <div className={styles.metaRow}>
              <Skeleton width="100px" height="16px" />
              <Skeleton width="130px" height="16px" />
              <Skeleton width="80px" height="16px" />
            </div>
          </div>
        </div>
        <div className={styles.actionBar}>
          <Skeleton width="140px" height="38px" style={{ borderRadius: 'var(--radius-md)' }} />
          <Skeleton width="90px" height="38px" style={{ borderRadius: 'var(--radius-md)' }} />
          <Skeleton width="90px" height="38px" style={{ borderRadius: 'var(--radius-md)' }} />
        </div>
        <div className={styles.photoGrid}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <Skeleton key={i} height="0" style={{ aspectRatio: '1', borderRadius: 'var(--radius-md)' }} />
          ))}
        </div>
      </div>
    );
  }

  if (!event) return null;

  return (
    <div className={styles.container}>
      <button type="button" className={styles.backLink} onClick={() => router.push('/events')}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M19 12H5M12 19l-7-7 7-7" />
        </svg>
        Back to Events
      </button>

      <CoverBanner
        event={event}
        onCoverChange={(updatedEvent) => setEvent(updatedEvent)}
        showToast={showToast}
      />

      <EventFaceSearch eventId={eventId} showToast={showToast} />

      <div className={styles.headerSection}>
        <div className={styles.eventInfo}>
          <h1 className={styles.eventTitle}>{event.name}</h1>
          <div className={styles.metaRow}>
            {event.date && (
              <span className={styles.metaItem}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
                {formatDate(event.date)}
              </span>
            )}
            {event.location && (
              <span className={styles.metaItem}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                {event.location}
              </span>
            )}
            <span className={styles.metaItem}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              {photosTotalCount || event.photo_count || 0} photo{(photosTotalCount || event.photo_count || 0) !== 1 ? 's' : ''}
            </span>
          </div>
        </div>
      </div>

      <div className={styles.actionBar}>
        <Button
          variant="primary"
          size="md"
          onClick={() => router.push(`/upload?event=${event.id}`)}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
          </svg>
          Upload Photos
        </Button>
        <Button variant="outline" size="md" onClick={() => setIsEditOpen(true)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
          </svg>
          Edit
        </Button>
        <Button variant="dangerGhost" size="md" onClick={() => setIsDeleteOpen(true)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
          Delete
        </Button>
      </div>

      {(() => {
        const pendingCount = photos.filter(
          (p) => p.processing_status === 'pending' || p.processing_status === 'processing'
        ).length;
        const doneCount = photos.filter((p) => p.processing_status === 'done').length;
        const totalLoaded = photos.length;
        if (pendingCount === 0 || photosLoading) return null;
        const pct = totalLoaded > 0 ? Math.round((doneCount / totalLoaded) * 100) : 0;
        return (
          <div className={styles.processingBanner}>
            <div className={styles.processingBannerIcon}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </div>
            <div className={styles.processingBannerContent}>
              <span className={styles.processingBannerText}>
                Processing {pendingCount} photo{pendingCount !== 1 ? 's' : ''}...
              </span>
              <div className={styles.processingBannerTrack}>
                <div className={styles.processingBannerBar} style={{ width: `${pct}%` }} />
              </div>
            </div>
            <span className={styles.processingBannerPct}>{pct}%</span>
          </div>
        );
      })()}

      {photosLoading ? (
        <div className={styles.photoGrid}>
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Skeleton key={i} height="0" style={{ aspectRatio: '1', borderRadius: 'var(--radius-md)' }} />
          ))}
        </div>
      ) : photos.length > 0 ? (
        <>
          <p className={styles.photoHeader}>
            {photosTotalCount} photo{photosTotalCount !== 1 ? 's' : ''}
          </p>
          <div className={styles.photoGrid}>
            {photos.map((photo, index) => (
              <PhotoThumbnail
                key={photo.id}
                photo={photo}
                event={event}
                index={index}
                onOpen={setLightboxIndex}
              />
            ))}
          </div>

          <div ref={sentinelRef} className={styles.scrollSentinel}>
            {photosLoadingMore && (
              <div className={styles.skeletonGrid}>
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <Skeleton key={i} height="0" style={{ aspectRatio: '1', borderRadius: 'var(--radius-md)' }} />
                ))}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className={styles.emptyGallery}>
          <EmptyState
            icon={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
            }
            title="No photos yet"
            description="Upload photos to this event to see them displayed here."
            action={{
              label: 'Upload Photos',
              onClick: () => router.push(`/upload?event=${event.id}`),
            }}
          />
        </div>
      )}

      <Modal
        isOpen={isEditOpen}
        onClose={() => !isSubmitting && setIsEditOpen(false)}
        title="Edit Event"
      >
        <EventForm
          initialData={event}
          onSubmit={handleEditSubmit}
          onCancel={() => setIsEditOpen(false)}
          loading={isSubmitting}
        />
      </Modal>

      <ConfirmDialog
        isOpen={isDeleteOpen}
        onClose={() => !isSubmitting && setIsDeleteOpen(false)}
        onConfirm={handleDelete}
        title="Delete Event"
        message={`Are you sure you want to delete "${event.name}"? This action cannot be undone and will delete all associated photos.`}
        loading={isSubmitting}
      />

      <PhotoLightbox
        photos={photos}
        initialIndex={lightboxIndex ?? 0}
        isOpen={lightboxIndex !== null}
        onClose={() => setLightboxIndex(null)}
        totalCount={photosTotalCount}
        onLoadMore={fetchMorePhotos}
      />
    </div>
  );
}
