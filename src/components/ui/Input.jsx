'use client';

import { useId } from 'react';
import styles from './Input.module.css';

export default function Input({
  label,
  type = 'text',
  placeholder,
  value,
  onChange,
  error,
  disabled = false,
  id: externalId,
  className = '',
  rightIcon,
  ...rest
}) {
  const generatedId = useId();
  const inputId = externalId || generatedId;
  const errorId = error ? `${inputId}-error` : undefined;

  return (
    <div className={`${styles.group} ${className}`}>
      {label && (
        <label htmlFor={inputId} className={styles.label}>
          {label}
        </label>
      )}
      <div className={styles.inputWrapper}>
        <input
          id={inputId}
          type={type}
          placeholder={placeholder}
          value={value}
          onChange={onChange}
          disabled={disabled}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={errorId}
          className={`${styles.input} ${error ? styles.inputError : ''} ${rightIcon ? styles.hasRightIcon : ''}`}
          {...rest}
        />
        {rightIcon && (
          <div className={styles.rightIcon}>{rightIcon}</div>
        )}
      </div>
      {error && <p id={errorId} className={styles.error} role="alert">{error}</p>}
    </div>
  );
}
