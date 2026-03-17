'use client';

import styles from './SearchBar.module.css';

export default function SearchBar({
  value = '',
  onChange,
  placeholder = 'Search...',
  onClear,
  className = '',
}) {
  return (
    <div className={`${styles.wrapper} ${className}`}>
      <svg className={styles.searchIcon} width="18" height="18" viewBox="0 0 18 18" fill="none">
        <path d="M8 14A6 6 0 108 2a6 6 0 000 12zM16 16l-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
      </svg>
      <input
        type="search"
        className={styles.input}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
      />
      {value && (
        <button
          className={styles.clearBtn}
          onClick={onClear}
          aria-label="Clear search"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M12 4L4 12M4 4l8 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          </svg>
        </button>
      )}
    </div>
  );
}
