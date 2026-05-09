'use client';

import { useCallback, useEffect, useMemo, useRef, useState, use } from 'react';
import Image from 'next/image';
import { Button, Input, Spinner } from '@/components/ui';
import FaceSearchUpload from '@/components/search/FaceSearchUpload';
import { PhotoLightbox } from '@/components/gallery';
import { useToast } from '@/hooks/useToast';
import { publicShareService } from '@/services/publicShareService';
import { downloadPhotos } from '@/lib/utils/downloadManager';
import { formatDate } from '@/lib/utils/formatters';
import styles from './page.module.css';

export default function PublicSharePage({ params }) {
  const { token } = use(params);
  const { showToast } = useToast();

  const [eventInfo, setEventInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [needsPasscode, setNeedsPasscode] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [authenticating, setAuthenticating] = useState(false);

  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState(null);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [lightboxSource, setLightboxSource] = useState('results'); // 'results' | 'gallery'
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(null);

  const [galleryPhotos, setGalleryPhotos] = useState([]);
  const [galleryCursor, setGalleryCursor] = useState(null);
  const [galleryHasMore, setGalleryHasMore] = useState(false);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [galleryTotal, setGalleryTotal] = useState(null);
  const [galleryError, setGalleryError] = useState(null);

  const resultsSectionRef = useRef(null);
  // Tracks whether we've kicked off the initial gallery load. A ref (not
  // state) because nothing renders based on it — it only gates the trigger
  // in loadEvent / handlePasscodeSubmit.
  const galleryInitializedRef = useRef(false);
  // Forwards the latest loadGallery to loadEvent without putting it in
  // loadEvent's dep array (loadGallery's identity changes whenever
  // galleryCursor updates, which would otherwise re-fire the loadEvent
  // effect on every gallery page).
  const loadGalleryRef = useRef(null);

  const loadEvent = useCallback(async () => {
    const { data, error } = await publicShareService.getEvent(token);
    setLoading(false);
    if (error) {
      setLoadError(error);
      return;
    }
    setEventInfo(data);
    setNeedsPasscode(!!data.needsPasscode);
    if (!data.needsPasscode && !galleryInitializedRef.current) {
      galleryInitializedRef.current = true;
      loadGalleryRef.current?.();
    }
  }, [token]);

  useEffect(() => {
    // loadEvent is a one-shot async kickoff: every internal setState happens
    // after the network await, so the cascading-render concern the rule is
    // designed to catch doesn't apply. The rule's static analysis traces
    // into the function regardless of awaits and produces a false positive
    // here. (The same pattern in events/[eventId]/page.jsx passes the rule —
    // small differences in the call graph trip it inconsistently.)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadEvent();
  }, [loadEvent]);

  const handlePasscodeSubmit = async (e) => {
    e.preventDefault();
    if (!passcode || authenticating) return;
    setAuthenticating(true);
    const { error } = await publicShareService.authenticate(token, passcode);
    setAuthenticating(false);
    if (error) {
      showToast({ type: 'error', message: error.message || 'Incorrect passcode' });
      return;
    }
    setPasscode('');
    setNeedsPasscode(false);
    if (!galleryInitializedRef.current) {
      galleryInitializedRef.current = true;
      loadGalleryRef.current?.();
    }
  };

  const handleSearch = useCallback(async (files) => {
    setSearching(true);
    setSelectedIds(new Set());
    const { data, error } = await publicShareService.searchByFace(token, files);
    setSearching(false);
    if (error) {
      // 401 means session expired or passcode required again
      if (error.status === 401) {
        setNeedsPasscode(true);
        showToast({ type: 'error', message: 'Please enter the passcode again' });
        return;
      }
      showToast({ type: 'error', message: error.message || 'Search failed' });
      return;
    }
    setResults(data);
    if (data.total === 0) {
      showToast({ type: 'info', message: 'No matching photos found.' });
    } else {
      showToast({ type: 'success', message: `Found ${data.total} match${data.total !== 1 ? 'es' : ''}` });
    }
  }, [token, showToast]);

  const handleNewSearch = () => {
    setResults(null);
    setSelectedIds(new Set());
  };

  const loadGallery = useCallback(async ({ append = false } = {}) => {
    setGalleryLoading(true);
    setGalleryError(null);
    const cursor = append ? galleryCursor : null;
    const { data, pagination, error } = await publicShareService.getEventPhotos(token, { cursor, limit: 50 });
    setGalleryLoading(false);
    if (error) {
      if (error.status === 401) {
        setNeedsPasscode(true);
        return;
      }
      setGalleryError(error.message || 'Failed to load photos');
      return;
    }
    setGalleryPhotos((prev) => (append ? [...prev, ...data] : data));
    setGalleryCursor(pagination?.nextCursor || null);
    setGalleryHasMore(!!pagination?.hasMore);
    if (!append && pagination?.total != null) setGalleryTotal(pagination.total);
  }, [token, galleryCursor]);

  // Keep loadGalleryRef pointed at the current loadGallery. loadEvent reads
  // it via the ref instead of taking loadGallery as a dep, so loadEvent's
  // identity stays stable across pagination updates.
  useEffect(() => {
    loadGalleryRef.current = loadGallery;
  });

  useEffect(() => {
    if (results && resultsSectionRef.current) {
      resultsSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [results]);

  const toggleSelect = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const matches = results?.matches || [];

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      if (prev.size === matches.length) return new Set();
      return new Set(matches.map((m) => m.id));
    });
  }, [matches]);

  const handleDownload = async () => {
    const selected = matches.filter((m) => selectedIds.has(m.id));
    if (selected.length === 0) return;

    setDownloading(true);
    setDownloadProgress({ phase: 'preparing', current: 0, total: selected.length });
    try {
      await downloadPhotos(selected, {
        presignUrl: publicShareService.presignUrl(token),
        onProgress: (p) => setDownloadProgress(p),
      });
      showToast({ type: 'success', message: 'Downloads started' });
    } catch (err) {
      showToast({ type: 'error', message: err.message || 'Download failed' });
    } finally {
      setDownloading(false);
      setDownloadProgress(null);
    }
  };

  const downloadPct = downloadProgress
    ? Math.round((downloadProgress.current / Math.max(1, downloadProgress.total)) * 100)
    : 0;

  const headerSubtitle = useMemo(() => {
    if (!eventInfo) return '';
    const parts = [];
    if (eventInfo.date) parts.push(formatDate(eventInfo.date));
    if (eventInfo.location) parts.push(eventInfo.location);
    return parts.join(' • ');
  }, [eventInfo]);

  if (loading) {
    return (
      <div className={styles.centeredState}>
        <Spinner size="lg" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className={styles.centeredState}>
        <div className={styles.errorCard}>
          <h1 className={styles.errorTitle}>Link unavailable</h1>
          <p className={styles.errorBody}>
            {loadError.status === 404
              ? 'This share link has been disabled or has expired. Please contact the event organizer.'
              : loadError.message || 'Something went wrong loading this page.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        {eventInfo.cover_url && (
          <Image
            src={eventInfo.cover_url}
            alt=""
            fill
            sizes="100vw"
            priority
            unoptimized
            className={styles.headerCover}
            aria-hidden="true"
          />
        )}
        <div className={styles.headerContent}>
          <h1 className={styles.headerTitle}>{eventInfo.name}</h1>
          {headerSubtitle && <p className={styles.headerMeta}>{headerSubtitle}</p>}
        </div>
      </header>

      <main className={styles.main}>
        {needsPasscode ? (
          <form className={styles.passcodeCard} onSubmit={handlePasscodeSubmit}>
            <h2 className={styles.passcodeTitle}>Enter passcode</h2>
            <p className={styles.passcodeBody}>
              The event organizer has protected this gallery with a passcode.
            </p>
            <Input
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Passcode"
              autoFocus
              disabled={authenticating}
            />
            <Button
              type="submit"
              variant="primary"
              size="lg"
              fullWidth
              loading={authenticating}
              disabled={!passcode || authenticating}
            >
              Continue
            </Button>
          </form>
        ) : (
          <>
            {results && (
              <section ref={resultsSectionRef} className={styles.resultsSection}>
                {downloading && (
                  <div className={styles.downloadOverlay}>
                    <Spinner size="lg" />
                    <p>
                      {downloadProgress?.phase === 'preparing'
                        ? 'Preparing download…'
                        : `Starting downloads… ${downloadProgress?.current || 0} of ${downloadProgress?.total || 0}`}
                    </p>
                    <div className={styles.progressTrack}>
                      <div className={styles.progressFill} style={{ width: `${downloadPct}%` }} />
                    </div>
                  </div>
                )}

                <div className={styles.resultsHeader}>
                  <div>
                    <h3 className={styles.resultsCount}>
                      {matches.length} match{matches.length !== 1 ? 'es' : ''}
                    </h3>
                    {matches.length > 0 && (
                      <button
                        type="button"
                        className={styles.linkBtn}
                        onClick={toggleSelectAll}
                        disabled={downloading}
                      >
                        {selectedIds.size === matches.length ? 'Deselect all' : 'Select all'}
                      </button>
                    )}
                  </div>
                  <div className={styles.resultsActions}>
                    {selectedIds.size > 0 && (
                      <Button
                        variant="primary"
                        size="md"
                        onClick={handleDownload}
                        loading={downloading}
                      >
                        Download {selectedIds.size} photo{selectedIds.size !== 1 ? 's' : ''}
                      </Button>
                    )}
                    <Button variant="outline" size="md" onClick={handleNewSearch} disabled={downloading}>
                      New search
                    </Button>
                  </div>
                </div>

                {matches.length > 0 ? (
                  <div className={styles.grid}>
                    {matches.map((photo, index) => {
                      const selected = selectedIds.has(photo.id);
                      return (
                        <div
                          key={photo.id}
                          className={`${styles.card} ${selected ? styles.cardSelected : ''}`}
                          role="button"
                          tabIndex={0}
                          onClick={() => { setLightboxSource('results'); setLightboxIndex(index); }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') { setLightboxSource('results'); setLightboxIndex(index); }
                          }}
                          aria-label={`Match ${index + 1}, ${Math.round(photo.similarity)}%`}
                        >
                          <Image
                            src={photo.thumbnailUrl || photo.url}
                            alt={`Match ${index + 1}`}
                            fill
                            sizes="(max-width: 600px) 33vw, (max-width: 900px) 25vw, 200px"
                            loading="lazy"
                            unoptimized
                            className={styles.cardImage}
                          />
                          <span className={styles.simBadge}>{Math.round(photo.similarity)}%</span>
                          <button
                            type="button"
                            className={`${styles.selectBtn} ${selected ? styles.selectBtnActive : ''}`}
                            onClick={(e) => { e.stopPropagation(); toggleSelect(photo.id); }}
                            aria-label={selected ? 'Deselect' : 'Select'}
                            disabled={downloading}
                          >
                            {selected && (
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                                <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z" />
                              </svg>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className={styles.emptyResults}>
                    <p>No photos matching this face were found in this event.</p>
                    <p className={styles.emptyHint}>Try a clearer reference photo with the face well-lit and front-facing.</p>
                  </div>
                )}
              </section>
            )}

            <section className={styles.searchSection}>
              <h2 className={styles.sectionHeading}>Find your photos</h2>
              <p className={styles.sectionLead}>
                Upload a clear photo of yourself and we&apos;ll find matching photos in this event.
              </p>
              <FaceSearchUpload
                onSearch={handleSearch}
                searching={searching}
                events={[]}
                disabled={downloading}
              />
            </section>

            <section className={styles.gallerySection}>
              <div className={styles.galleryHeader}>
                <h2 className={styles.sectionHeading}>
                  Browse all photos
                  {galleryTotal != null && <span className={styles.galleryCount}> ({galleryTotal})</span>}
                </h2>
              </div>

              {galleryError && (
                <p className={styles.galleryError}>{galleryError}</p>
              )}

              {galleryPhotos.length > 0 && (
                <div className={styles.grid}>
                  {galleryPhotos.map((photo, index) => (
                    <div
                      key={photo.id}
                      className={styles.card}
                      role="button"
                      tabIndex={0}
                      onClick={() => { setLightboxSource('gallery'); setLightboxIndex(index); }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { setLightboxSource('gallery'); setLightboxIndex(index); }
                      }}
                      aria-label={`Photo ${index + 1}`}
                    >
                      <Image
                        src={photo.thumbnailUrl || photo.url}
                        alt={`Photo ${index + 1}`}
                        fill
                        sizes="(max-width: 600px) 33vw, (max-width: 900px) 25vw, 200px"
                        loading="lazy"
                        unoptimized
                        className={styles.cardImage}
                      />
                    </div>
                  ))}
                </div>
              )}

              {galleryLoading && galleryPhotos.length === 0 && (
                <div className={styles.galleryLoading}>
                  <Spinner size="md" />
                </div>
              )}

              {!galleryLoading && galleryPhotos.length === 0 && !galleryError && (
                <p className={styles.emptyHint}>No photos available for this event yet.</p>
              )}

              {galleryHasMore && (
                <div className={styles.galleryLoadMore}>
                  <Button
                    variant="outline"
                    size="md"
                    onClick={() => loadGallery({ append: true })}
                    loading={galleryLoading}
                    disabled={galleryLoading || downloading}
                  >
                    Load more
                  </Button>
                </div>
              )}
            </section>
          </>
        )}
      </main>

      <footer className={styles.footer}>
        <p>Powered by PaksitPhotos</p>
      </footer>

      {!downloading && (() => {
        const lightboxPhotos = lightboxSource === 'gallery' ? galleryPhotos : matches;
        return (
          <PhotoLightbox
            photos={lightboxPhotos}
            initialIndex={lightboxIndex ?? 0}
            isOpen={lightboxIndex !== null}
            onClose={() => setLightboxIndex(null)}
            totalCount={lightboxPhotos.length}
            presignUrl={publicShareService.presignUrl(token)}
            enableDisplayGen={false}
          />
        );
      })()}
    </div>
  );
}
