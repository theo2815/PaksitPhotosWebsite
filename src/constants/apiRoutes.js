export const API_ROUTES = {
  EVENTS: '/api/events',
  EVENT: (id) => `/api/events/${id}`,
  EVENT_COVER: (id) => `/api/events/${id}/cover`,
  PHOTOS: '/api/photos',
  PHOTO: (id) => `/api/photos/${id}`,
  UPLOAD_PRESIGN: '/api/upload/presign',
  UPLOAD_COMPLETE: '/api/upload/complete',
  SEARCH_FACE: '/api/search/face',
};
