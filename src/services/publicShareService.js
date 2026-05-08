function publicRoute(token, suffix = '') {
  const base = `/api/public/events/${encodeURIComponent(token)}`;
  return suffix ? `${base}${suffix}` : base;
}

export const publicShareService = {
  presignUrl: (token) => publicRoute(token, '/download/presign'),

  getEvent: async (token) => {
    try {
      const response = await fetch(publicRoute(token), {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });
      const result = await response.json();
      if (!response.ok) {
        return { data: null, error: { ...result.error, status: response.status } };
      }
      return { data: result.data, error: null };
    } catch (error) {
      return { data: null, error: { message: error.message || 'Network error' } };
    }
  },

  authenticate: async (token, passcode) => {
    try {
      const response = await fetch(publicRoute(token, '/auth'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const result = await response.json();
      if (!response.ok) {
        return { data: null, error: { ...result.error, status: response.status } };
      }
      return { data: result.data, error: null };
    } catch (error) {
      return { data: null, error: { message: error.message || 'Network error' } };
    }
  },

  getEventPhotos: async (token, { cursor, limit = 50 } = {}) => {
    try {
      const params = new URLSearchParams();
      if (cursor) params.set('cursor', cursor);
      if (limit) params.set('limit', String(limit));
      const url = publicRoute(token, `/photos${params.toString() ? `?${params}` : ''}`);
      const response = await fetch(url, { method: 'GET' });
      const result = await response.json();
      if (!response.ok) {
        return { data: null, pagination: null, error: { ...result.error, status: response.status } };
      }
      return { data: result.data, pagination: result.pagination, error: null };
    } catch (error) {
      return { data: null, pagination: null, error: { message: error.message || 'Network error' } };
    }
  },

  searchByFace: async (token, files, { threshold } = {}) => {
    try {
      const formData = new FormData();
      for (const f of files) formData.append('photos', f);
      if (threshold) formData.append('threshold', String(threshold));

      const response = await fetch(publicRoute(token, '/search/face'), {
        method: 'POST',
        body: formData,
      });
      const result = await response.json();
      if (!response.ok) {
        return { data: null, error: { ...result.error, status: response.status } };
      }
      return { data: result.data, error: null };
    } catch (error) {
      return { data: null, error: { message: error.message || 'Network error' } };
    }
  },
};
