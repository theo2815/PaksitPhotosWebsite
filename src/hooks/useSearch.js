'use client';

import { useState, useCallback } from 'react';
import { searchService } from '@/services/searchService';

/**
 * Status phases: null | 'uploading' | 'analyzing' | 'done'
 */
export function useSearch() {
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);

  const searchByFace = useCallback(async (files, options = {}) => {
    setSearching(true);
    setError(null);
    setResults(null);
    setStatus('uploading');

    // Note: previously had a 200ms artificial setTimeout here to make the
    // "uploading" → "analyzing" UI flicker visible. Removed — pure dead time.
    setStatus('analyzing');

    const { data, error: searchError } = await searchService.searchByFace(files, options);

    if (searchError) {
      setError(searchError.message || 'Search failed');
      setSearching(false);
      setStatus(null);
      return null;
    }

    setResults(data);
    setStatus('done');
    setSearching(false);
    return data;
  }, []);

  const clearResults = useCallback(() => {
    setResults(null);
    setError(null);
    setStatus(null);
  }, []);

  return {
    results,
    searching,
    status,
    error,
    searchByFace,
    clearResults,
  };
}
