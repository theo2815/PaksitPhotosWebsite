/**
 * Parse a date string safely. Date-only strings like "2026-03-19" are parsed
 * as UTC midnight, which shifts to the previous day in US timezones.
 * Appending T12:00:00 avoids this off-by-one issue.
 */
function parseDate(dateString) {
  if (!dateString) return null;
  // Date-only format: YYYY-MM-DD (no time component)
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
    return new Date(dateString + 'T12:00:00');
  }
  return new Date(dateString);
}

export function formatDate(dateString) {
  const date = parseDate(dateString);
  if (!date) return '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

export function formatDateShort(dateString) {
  const date = parseDate(dateString);
  if (!date) return '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function formatNumber(number) {
  if (number === null || number === undefined) return '0';
  return new Intl.NumberFormat('en-US').format(number);
}

export function timeAgo(dateString) {
  if (!dateString) return '';
  const date = new Date(dateString);
  const now = new Date();
  const seconds = Math.round((now - date) / 1000);
  const minutes = Math.round(seconds / 60);
  const hours = Math.round(minutes / 60);
  const days = Math.round(hours / 24);

  if (seconds < 60) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days}d ago`;
  
  return formatDate(dateString);
}
