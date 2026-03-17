import styles from './Avatar.module.css';

function getInitials(name) {
  if (!name) return '?';
  return name
    .split(' ')
    .map((word) => word[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
}

export default function Avatar({ src, alt, name, size = 'md' }) {
  if (src) {
    return (
      <img
        src={src}
        alt={alt || name || 'Avatar'}
        className={`${styles.avatar} ${styles[size]}`}
      />
    );
  }

  if (name) {
    return (
      <div
        className={`${styles.avatar} ${styles.initials} ${styles[size]}`}
        aria-label={name}
      >
        {getInitials(name)}
      </div>
    );
  }

  return (
    <div className={`${styles.avatar} ${styles.fallback} ${styles[size]}`}>
      <svg viewBox="0 0 20 20" fill="currentColor" className={styles.fallbackIcon}>
        <path d="M10 10a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM3 17.5c0-3.59 2.91-6.5 7-6.5s7 2.91 7 6.5" />
      </svg>
    </div>
  );
}
