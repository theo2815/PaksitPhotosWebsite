'use client';

import Spinner from './Spinner';
import styles from './Button.module.css';

export default function Button({
  variant = 'primary',
  size = 'md',
  disabled = false,
  loading = false,
  fullWidth = false,
  type = 'button',
  onClick,
  children,
  className = '',
  ...rest
}) {
  const classNames = [
    styles.btn,
    styles[variant],
    styles[size],
    fullWidth ? styles.fullWidth : '',
    loading ? styles.loading : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type={type}
      className={classNames}
      disabled={disabled || loading}
      onClick={onClick}
      {...rest}
    >
      <span className={styles.content}>
        {loading && (
          <span className={styles.spinnerOverlay}>
            <Spinner size="sm" />
          </span>
        )}
        <span className={loading ? styles.hiddenText : styles.visibleText}>{children}</span>
      </span>
    </button>
  );
}
