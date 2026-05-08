import { API_ROUTES } from '@/constants/apiRoutes';

export const photoService = {
  getPhotos: async (eventId, { page = 1, limit = 50, status, cursor, signal } = {}) => {
    try {
      const query = new URLSearchParams({ eventId, limit: String(limit) });
      if (cursor) {
        query.append('cursor', cursor); // cursor-based: skips OFFSET entirely
      } else {
        query.append('page', String(page)); // offset fallback for first page
      }
      if (status) query.append('status', status);

      const response = await fetch(`${API_ROUTES.PHOTOS}?${query.toString()}`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        signal,
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Failed to fetch photos');
      return { data: result.data, pagination: result.pagination, error: null };
    } catch (error) {
      return { data: null, pagination: null, error };
    }
  },

  getPhoto: async (photoId) => {
    try {
      const response = await fetch(API_ROUTES.PHOTO(photoId), {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Failed to fetch photo');
      return { data: result.data, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },

  deletePhoto: async (photoId) => {
    try {
      const response = await fetch(API_ROUTES.PHOTO(photoId), {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!response.ok) {
        if (response.status !== 204) {
          const result = await response.json();
          throw new Error(result.error?.message || 'Failed to delete photo');
        }
      }
      return { data: true, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },

};
