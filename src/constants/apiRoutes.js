export const API_ROUTES = {
  EVENTS: '/api/events',
  EVENT: (id) => `/api/events/${id}`,
  EVENT_COVER: (id) => `/api/events/${id}/cover`,
  EVENT_SHARE_ROTATE: (id) => `/api/events/${id}/share/rotate`,
  PHOTOS: '/api/photos',
  PHOTO: (id) => `/api/photos/${id}`,
  UPLOAD_PRESIGN: '/api/upload/presign',
  UPLOAD_COMPLETE: '/api/upload/complete',
  SEARCH_FACE: '/api/search/face',
  PHOTO_DOWNLOAD_PRESIGN: '/api/photos/download/presign',
  PHOTO_DOWNLOAD_BATCH: '/api/photos/download/batch',
};
