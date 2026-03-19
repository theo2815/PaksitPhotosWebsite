'use client';

import { useState, useMemo, useEffect, useRef } from 'react';
import { useEvents } from '@/hooks/useEvents';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { Button, Modal, Skeleton, EmptyState, ConfirmDialog, SearchBar, Spinner } from '@/components/ui';
import { EventCard, EventForm } from '@/components/events';
import styles from './page.module.css';

function CardSkeleton() {
  return (
    <div className={styles.skeletonCard}>
      <Skeleton height="180px" className={styles.skeletonCover} />
      <div className={styles.skeletonBody}>
        <Skeleton width="75%" height="16px" />
        <div className={styles.skeletonMeta}>
          <Skeleton width="100px" height="12px" />
          <Skeleton width="120px" height="12px" />
        </div>
        <Skeleton width="90%" height="12px" />
      </div>
      <div className={styles.skeletonFooter}>
        <Skeleton width="90px" height="14px" />
      </div>
    </div>
  );
}

export default function EventsPage() {
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const debounceRef = useRef(null);

  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 300);
    return () => clearTimeout(debounceRef.current);
  }, [searchQuery]);

  const {
    events,
    loading,
    searching,
    loadingMore,
    hasMore,
    totalCount,
    fetchMore,
    createEvent,
    updateEvent,
    deleteEvent,
  } = useEvents({ searchTerm: debouncedSearch });

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const totalPhotos = useMemo(
    () => events.reduce((sum, ev) => sum + (ev.photo_count || 0), 0),
    [events]
  );

  const isSearching = debouncedSearch.length > 0;

  const sentinelRef = useInfiniteScroll({
    onLoadMore: fetchMore,
    hasMore,
    loading: loadingMore,
  });

  const handleCreateClick = () => {
    setSelectedEvent(null);
    setIsFormOpen(true);
  };

  const handleEditClick = (event) => {
    setSelectedEvent(event);
    setIsFormOpen(true);
  };

  const handleDeleteClick = (event) => {
    setSelectedEvent(event);
    setIsDeleteOpen(true);
  };

  const handleFormSubmit = async (formData) => {
    setIsSubmitting(true);
    const result = selectedEvent
      ? await updateEvent(selectedEvent.id, formData)
      : await createEvent({ ...formData, status: 'active' });
    setIsSubmitting(false);
    if (result) {
      setIsFormOpen(false);
      setSelectedEvent(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!selectedEvent) return;
    setIsSubmitting(true);
    const success = await deleteEvent(selectedEvent.id);
    if (success) {
      setIsDeleteOpen(false);
      setSelectedEvent(null);
    }
    setIsSubmitting(false);
  };

  const renderContent = () => {
    if (loading) {
      return (
        <div className={styles.grid}>
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      );
    }

    if (events.length === 0 && !isSearching) {
      return (
        <div className={styles.emptyWrapper}>
          <EmptyState
            icon={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
            }
            title="No events yet"
            description="Create your first event to start uploading and managing photos."
            action={{ label: 'Create Event', onClick: handleCreateClick }}
          />
        </div>
      );
    }

    if (events.length === 0 && isSearching) {
      return (
        <div className={styles.emptyWrapper}>
          <EmptyState
            icon={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            }
            title="No matching events"
            description={`No events found for "${searchQuery}". Try a different search term.`}
            secondaryAction={{ label: 'Clear search', onClick: () => setSearchQuery('') }}
          />
        </div>
      );
    }

    return (
      <>
        <div className={`${styles.grid} ${searching ? styles.gridSearching : ''}`}>
          {events.map((event, index) => (
            <EventCard
              key={event.id}
              event={event}
              onEdit={handleEditClick}
              onDelete={handleDeleteClick}
              style={{ animationDelay: `${index * 60}ms` }}
            />
          ))}
        </div>

        <div ref={sentinelRef} className={styles.scrollSentinel}>
          {loadingMore && (
            <div className={styles.loadingMore}>
              <Spinner size="sm" />
              <span>Loading more events...</span>
            </div>
          )}
        </div>
      </>
    );
  };

  return (
    <div className={styles.container}>
      <div className={styles.pageHeader}>
        <div className={styles.titleSection}>
          <h1 className={styles.pageTitle}>Events Dashboard</h1>
          {!loading && events.length > 0 && (
            <p className={styles.stats}>
              {totalCount} event{totalCount !== 1 ? 's' : ''} &middot;{' '}
              {totalPhotos.toLocaleString()} total photos
            </p>
          )}
        </div>
        <Button variant="primary" size="md" onClick={handleCreateClick}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M8 3.5V12.5M3.5 8H12.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Create Event
        </Button>
      </div>

      {!loading && (events.length > 0 || isSearching) && (
        <div className={styles.searchSection}>
          <SearchBar
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onClear={() => setSearchQuery('')}
            placeholder="Search events by name or location..."
          />
        </div>
      )}

      {renderContent()}

      <Modal
        isOpen={isFormOpen}
        onClose={() => !isSubmitting && setIsFormOpen(false)}
        title={selectedEvent ? 'Edit Event' : 'Create New Event'}
      >
        <EventForm
          initialData={selectedEvent}
          onSubmit={handleFormSubmit}
          onCancel={() => setIsFormOpen(false)}
          loading={isSubmitting}
        />
      </Modal>

      <ConfirmDialog
        isOpen={isDeleteOpen}
        onClose={() => !isSubmitting && setIsDeleteOpen(false)}
        onConfirm={handleConfirmDelete}
        title="Delete Event"
        message={`Are you sure you want to delete "${selectedEvent?.name}"? This action cannot be undone and will delete all associated photos.`}
        loading={isSubmitting}
      />
    </div>
  );
}
