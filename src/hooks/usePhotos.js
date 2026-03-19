'use client';

import { useState, useCallback, useRef } from 'react';
import { photoService } from '@/services/photoService';

const PAGE_SIZE = 50;
// Keep at most this many photos in state to prevent browser memory bloat.
// With 20K photos at ~1KB each, unlimited accumulation would use 20MB+ of heap.
const MAX_PHOTOS_IN_STATE = 2000;

export function usePhotos(eventId) {
  const [photos, setPhotos] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [totalCount, setTotalCount] = useState(0);
  // cursor replaces page tracking — null means "start from beginning"
  const cursorRef = useRef(null);
  const loadingMoreRef = useRef(false);

  const fetchPhotos = useCallback(async (opts = {}) => {
    if (!eventId) return;
    setLoading(true);
    cursorRef.current = null; // reset cursor on fresh load

    const { data, pagination, error } = await photoService.getPhotos(eventId, {
      page: 1,
      limit: PAGE_SIZE,
      signal: opts.signal,
    });

    if (error) {
      if (error.name !== 'AbortError') console.error('Failed to fetch photos:', error);
      setLoading(false);
      return;
    }

    setPhotos(data || []);
    setTotalCount(pagination?.total || 0);
    setHasMore(pagination?.hasMore ?? (pagination ? pagination.page < pagination.totalPages : false));
    cursorRef.current = pagination?.nextCursor ?? null;
    setLoading(false);
  }, [eventId]);

  const fetchMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || !eventId) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);

    const { data, pagination, error } = await photoService.getPhotos(eventId, {
      cursor: cursorRef.current,   // cursor-based: O(1) regardless of page depth
      limit: PAGE_SIZE,
    });

    if (error) {
      loadingMoreRef.current = false;
      setLoadingMore(false);
      return;
    }

    if (data && data.length > 0) {
      cursorRef.current = pagination?.nextCursor ?? null;
      setPhotos((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const newPhotos = data.filter((p) => !existingIds.has(p.id));
        const combined = [...prev, ...newPhotos];
        // Evict oldest photos if we exceed the cap to prevent memory bloat
        if (combined.length > MAX_PHOTOS_IN_STATE) {
          return combined.slice(combined.length - MAX_PHOTOS_IN_STATE);
        }
        return combined;
      });
      setHasMore(pagination?.hasMore ?? false);
    } else {
      setHasMore(false);
    }

    loadingMoreRef.current = false;
    setLoadingMore(false);
  }, [hasMore, eventId]);

  return {
    photos,
    loading,
    loadingMore,
    hasMore,
    totalCount,
    fetchPhotos,
    fetchMore,
    setPhotos,
  };
}
