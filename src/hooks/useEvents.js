'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { eventService } from '@/services/eventService';
import { useToast } from './useToast';

const PAGE_SIZE = 20;

export function useEvents({ searchTerm = '' } = {}) {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [hasMore, setHasMore] = useState(true);
  const [totalCount, setTotalCount] = useState(0);
  const { showToast } = useToast();
  const pageRef = useRef(1);
  const searchRef = useRef(searchTerm);
  const mountedRef = useRef(true);
  const loadingMoreRef = useRef(false);

  const abortRef = useRef(null);

  // useState (not useRef) for prev-prop tracking: React 19's react-hooks/refs
  // rule forbids ref access during render, while setState during render is
  // the recommended pattern for prop-driven resets.
  const [prevSearchTerm, setPrevSearchTerm] = useState(searchTerm);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);

  // Keep searchRef pointed at the latest search term for fetchMore to read
  // without growing its dependency array (it would otherwise reset pagination
  // on every keystroke).
  useEffect(() => {
    searchRef.current = searchTerm;
  });

  if (prevSearchTerm !== searchTerm) {
    setPrevSearchTerm(searchTerm);
    if (hasLoadedOnce) {
      setSearching(true);
    } else {
      setLoading(true);
    }
    setError(null);
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const fetchEvents = useCallback(async (term) => {
    pageRef.current = 1;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const { data, pagination, error: fetchError } = await eventService.getEvents({
      page: 1,
      limit: PAGE_SIZE,
      searchTerm: term || undefined,
      signal: controller.signal,
    });

    if (!mountedRef.current) return;

    if (fetchError) {
      if (fetchError.name === 'AbortError') return;
      setError(fetchError.message);
      showToast({ type: 'error', message: 'Failed to load events' });
    } else {
      setEvents(data || []);
      setTotalCount(pagination?.total || 0);
      setHasMore(pagination ? pagination.page < pagination.totalPages : false);
    }
    setHasLoadedOnce(true);
    setLoading(false);
    setSearching(false);
  }, [showToast]);

  const fetchMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore) return;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    const nextPage = pageRef.current + 1;

    const { data, pagination, error: fetchError } = await eventService.getEvents({
      page: nextPage,
      limit: PAGE_SIZE,
      searchTerm: searchRef.current || undefined,
      signal: abortRef.current?.signal,
    });

    if (fetchError) {
      if (fetchError.name === 'AbortError') { loadingMoreRef.current = false; setLoadingMore(false); return; }
      showToast({ type: 'error', message: 'Failed to load more events' });
    } else if (data && data.length > 0) {
      pageRef.current = nextPage;
      setEvents((prev) => [...prev, ...data]);
      setTotalCount(pagination?.total || 0);
      setHasMore(pagination ? pagination.page < pagination.totalPages : false);
    } else {
      setHasMore(false);
    }
    loadingMoreRef.current = false;
    setLoadingMore(false);
  }, [hasMore, showToast]);

  useEffect(() => {
    // fetchEvents has no setState before its first await — every state
    // update happens after the network response, which is async to this
    // effect body. The rule's static analysis produces a false positive
    // because it traces into the useCallback'd function regardless of awaits.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchEvents(searchTerm);
  // fetchEvents identity changes only with showToast — including it would
  // re-fire the search on every toast.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchTerm]);

  const createEvent = async (eventData) => {
    const { data, error } = await eventService.createEvent(eventData);
    if (error) {
      showToast({ type: 'error', message: error.message });
      return null;
    }
    setEvents((prev) => [data, ...prev]);
    setTotalCount((c) => c + 1);
    showToast({ type: 'success', message: 'Event created successfully' });
    return data;
  };

  const updateEvent = async (id, eventData) => {
    const { data, error } = await eventService.updateEvent(id, eventData);
    if (error) {
      showToast({ type: 'error', message: error.message });
      return null;
    }
    setEvents((prev) => prev.map((e) => (e.id === id ? data : e)));
    showToast({ type: 'success', message: 'Event updated successfully' });
    return data;
  };

  const deleteEvent = async (id) => {
    const { error } = await eventService.deleteEvent(id);
    if (error) {
      showToast({ type: 'error', message: error.message });
      return false;
    }
    setEvents((prev) => prev.filter((e) => e.id !== id));
    setTotalCount((c) => Math.max(0, c - 1));
    showToast({ type: 'success', message: 'Event deleted successfully' });
    return true;
  };

  return {
    events,
    loading,
    searching,
    loadingMore,
    error,
    hasMore,
    totalCount,
    refetch: () => fetchEvents(searchRef.current),
    fetchMore,
    createEvent,
    updateEvent,
    deleteEvent,
  };
}
