import { API_ROUTES } from '@/constants/apiRoutes';

export const searchService = {
  /**
   * Search by face using one or multiple reference images.
   * @param {File|File[]} files - Single file or array of files
   */
  searchByFace: async (files, { eventId, threshold } = {}) => {
    try {
      const formData = new FormData();
      const fileArray = Array.isArray(files) ? files : [files];
      for (const file of fileArray) {
        formData.append('photos', file);
      }
      if (eventId) formData.append('eventId', eventId);
      if (threshold) formData.append('threshold', String(threshold));

      const response = await fetch(API_ROUTES.SEARCH_FACE, {
        method: 'POST',
        body: formData,
      });

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error?.message || 'Face search failed');
      }

      return { data: result.data, error: null };
    } catch (error) {
      return { data: null, error };
    }
  },
};
