/**
 * Utilities for building human-readable download filenames.
 *
 * S3 key format: events/{eventId}/{uuid}_{originalFilename}.ext
 * Target format: {EventName}_{YYYY-MM-DD}_{originalFilename}.ext
 */

const UUID_PREFIX_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_/i;

/**
 * Strips the UUID prefix from the last segment of an S3 key and returns the
 * original filename as uploaded by the user.
 *
 * "events/abc/550e8400-e29b-41d4-a716-446655440000_IMG_0011.jpg"
 *   → "IMG_0011.jpg"
 */
export function extractOriginalFilename(s3Key) {
  const segment = s3Key.split('/').pop() || 'photo.jpg';
  const stripped = segment.replace(UUID_PREFIX_RE, '');
  return stripped || segment;
}

/**
 * Converts a raw string into a safe filename component:
 * trims whitespace, replaces runs of unsafe characters with a single
 * underscore, and strips leading/trailing underscores.
 */
function safePart(str, maxLen = 50) {
  return (str || '')
    .trim()
    .replace(/[^a-zA-Z0-9]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, maxLen);
}

/**
 * Builds a human-readable filename for a downloaded photo.
 *
 * @param {string} s3Key      - Full S3 object key
 * @param {string} eventName  - Event name from the database
 * @param {string|null} eventDate - Event date (ISO string or YYYY-MM-DD)
 * @param {string|null} customLabel - Optional user-provided label (replaces eventName as prefix)
 * @returns {string}          - e.g. "John_Doe_2026-03-19_IMG_0011.jpg"
 */
export function buildPhotoFilename(s3Key, eventName, eventDate, customLabel) {
  const original = extractOriginalFilename(s3Key);

  const dotIndex = original.lastIndexOf('.');
  const base = dotIndex > 0 ? original.slice(0, dotIndex) : original;
  const ext = dotIndex > 0 ? original.slice(dotIndex).toLowerCase() : '';

  // customLabel takes priority over eventName when provided
  const prefix = customLabel
    ? safePart(customLabel)
    : safePart(eventName);

  const parts = [
    prefix || 'event',
    eventDate ? String(eventDate).slice(0, 10) : null,  // YYYY-MM-DD
    safePart(base) || 'photo',
  ].filter(Boolean);

  return `${parts.join('_')}${ext}`;
}

/**
 * Deduplicates a filename by appending _1, _2, … when collisions occur.
 * Mutates `usedNames` (Map<string, number>) as a counter.
 *
 * @param {string} name         - Candidate filename
 * @param {Map<string,number>}  usedNames - Tracks how many times each name was used
 * @returns {string}            - Unique filename
 */
export function deduplicateFilename(name, usedNames) {
  const count = usedNames.get(name) || 0;
  usedNames.set(name, count + 1);
  if (count === 0) return name;

  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  return `${base}_${count}${ext}`;
}
