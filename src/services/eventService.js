import { API_ROUTES } from '@/constants/apiRoutes';

export const eventService = {
  getEvents: async (options = {}) => {
    try {
      const query = new URLSearchParams();
      if (options.status) query.append('status', options.status);
      if (options.searchTerm) query.append('q', options.searchTerm);
      if (options.page) query.append('page', String(options.page));
      if (options.limit) query.append('limit', String(options.limit));
      
      const queryString = query.toString() ? `?${query.toString()}` : '';
      
      const response = await fetch(`${API_ROUTES.EVENTS}${queryString}`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        signal: options.signal,
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Failed to fetch events');
      return { data: result.data, pagination: result.pagination, error: null };
    } catch (error) {
      return { data: null, pagination: null, error };
    }
  },

  getEvent: async (id, options = {}) => {
    try {
      const response = await fetch(API_ROUTES.EVENT(id), {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        signal: options.signal,
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Failed to fetch event');
      return { data: result.data, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },

  createEvent: async (eventData) => {
    try {
      const response = await fetch(API_ROUTES.EVENTS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(eventData),
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Failed to create event');
      return { data: result.data, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },

  updateEvent: async (id, eventData) => {
    try {
      const response = await fetch(API_ROUTES.EVENT(id), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(eventData),
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Failed to update event');
      return { data: result.data, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },

  deleteEvent: async (id) => {
    try {
      const response = await fetch(API_ROUTES.EVENT(id), {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!response.ok) {
        if (response.status !== 204) {
          const result = await response.json();
          throw new Error(result.error?.message || 'Failed to delete event');
        }
      }
      return { data: true, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },

  setCoverPhoto: async (eventId, s3Key) => {
    try {
      const response = await fetch(API_ROUTES.EVENT_COVER(eventId), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ s3Key }),
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Failed to set cover photo');
      return { data: result.data, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },

  uploadCoverPhoto: async (eventId, file) => {
    try {
      // 1. Get presigned URL
      const presignRes = await fetch(API_ROUTES.EVENT_COVER(eventId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, contentType: file.type }),
      });
      const presignResult = await presignRes.json();
      if (!presignRes.ok) throw new Error(presignResult.error?.message || 'Failed to get upload URL');

      // 2. Upload to S3
      const uploadRes = await fetch(presignResult.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
      });
      if (!uploadRes.ok) throw new Error('Failed to upload cover photo');

      // 3. Confirm cover and update event
      const confirmRes = await fetch(API_ROUTES.EVENT_COVER(eventId), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ s3Key: presignResult.s3Key }),
      });
      const confirmResult = await confirmRes.json();
      if (!confirmRes.ok) throw new Error(confirmResult.error?.message || 'Failed to set cover photo');

      return { data: confirmResult.data, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },

  removeCoverPhoto: async (eventId) => {
    try {
      const response = await fetch(API_ROUTES.EVENT_COVER(eventId), {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Failed to remove cover photo');
      return { data: result.data, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },

  updateShareSettings: async (id, settings) => {
    try {
      const response = await fetch(API_ROUTES.EVENT(id), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Failed to update share settings');
      return { data: result.data, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },

  rotateShareToken: async (id) => {
    try {
      const response = await fetch(API_ROUTES.EVENT_SHARE_ROTATE(id), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Failed to rotate share token');
      return { data: result.data, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },
};
