'use client';

import { useState, useEffect, useCallback } from 'react';
import { FaceSearchUpload, SearchResults } from '@/components/search';
import { useSearch } from '@/hooks';
import { eventService } from '@/services/eventService';
import { useToast } from '@/hooks/useToast';
import { downloadPhotos } from '@/lib/utils/downloadManager';
import styles from './page.module.css';

export default function SearchPage() {
  const { results, searching, status, error, searchByFace, clearResults } = useSearch();
  const { showToast } = useToast();
  const [events, setEvents] = useState([]);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      const { data } = await eventService.getEvents({
        status: 'active',
        limit: 50,
        signal: controller.signal,
      });
      if (data) setEvents(data);
      setEventsLoading(false);
    })();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (error) {
      showToast({ type: 'error', message: error });
    }
  }, [error, showToast]);

  const handleSearch = useCallback(async (files, options) => {
    await searchByFace(files, options);
  }, [searchByFace]);

  const handleNewSearch = useCallback(() => {
    clearResults();
  }, [clearResults]);

  const handleDownloadSelected = useCallback(async (photos, opts = {}) => {
    setDownloading(true);
    const totalCount = photos.length;
    setDownloadProgress({ current: 0, total: totalCount });

    try {
      const result = await downloadPhotos(photos, {
        label: opts.label || undefined,
        onProgress: ({ phase, current, total: t }) => {
          setDownloadProgress({ current, total: t, phase });
        },
      });

      showToast({
        type: result.failed === 0 ? 'success' : 'warning',
        message: totalCount === 1
          ? 'Photo downloaded'
          : result.failed === 0
            ? `Downloaded ${result.success} photos`
            : `Downloaded ${result.success} of ${totalCount} photos`,
      });
    } catch {
      showToast({ type: 'error', message: 'Download failed. Please try again.' });
    } finally {
      setDownloading(false);
      setDownloadProgress(null);
    }
  }, [showToast]);

  const busy = searching || downloading;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h2 className={styles.title}>Face Search</h2>
        <p className={styles.subtitle}>
          Upload reference photos to find matching faces across event photos
        </p>
      </header>

      {!results && (
        <FaceSearchUpload
          onSearch={handleSearch}
          searching={searching}
          status={status}
          events={events}
          disabled={eventsLoading || downloading}
        />
      )}

      <SearchResults
        results={results}
        searching={searching}
        status={status}
        onNewSearch={handleNewSearch}
        onDownloadSelected={handleDownloadSelected}
        downloading={downloading}
        downloadProgress={downloadProgress}
      />
    </div>
  );
}
