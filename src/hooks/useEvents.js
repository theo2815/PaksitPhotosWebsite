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
  const initialLoadDone = useRef(false);
  const loadingMoreRef = useRef(false);
  searchRef.current = searchTerm;

  const abortRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const fetchEvents = useCallback(async (term) => {
    const isSearch = initialLoadDone.current;
    if (isSearch) {
      setSearching(true);
    } else {
      setLoading(true);
    }
    setError(null);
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
    initialLoadDone.current = true;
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
    fetchEvents(searchTerm);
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
