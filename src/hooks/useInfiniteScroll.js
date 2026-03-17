'use client';

import { useEffect, useRef, useCallback } from 'react';

export function useInfiniteScroll({ onLoadMore, hasMore, loading, rootMargin = '200px' }) {
  const callbackRef = useRef(onLoadMore);
  const hasMoreRef = useRef(hasMore);
  const loadingRef = useRef(loading);
  const observerRef = useRef(null);
  const nodeRef = useRef(null);

  callbackRef.current = onLoadMore;
  hasMoreRef.current = hasMore;
  loadingRef.current = loading;

  useEffect(() => {
    observerRef.current = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && hasMoreRef.current && !loadingRef.current) {
          callbackRef.current();
        }
      },
      { rootMargin, threshold: 0 }
    );

    if (nodeRef.current) {
      observerRef.current.observe(nodeRef.current);
    }

    return () => observerRef.current?.disconnect();
  }, [rootMargin]);

  const sentinelRef = useCallback((node) => {
    if (nodeRef.current && observerRef.current) {
      observerRef.current.unobserve(nodeRef.current);
    }
    nodeRef.current = node;
    if (node && observerRef.current) {
      observerRef.current.observe(node);
    }
  }, []);

  return sentinelRef;
}
