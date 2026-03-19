'use client';

export default function GlobalError({ error, reset }) {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '1rem',
        backgroundColor: 'var(--color-bg)',
        color: 'var(--color-text)',
        fontFamily: 'var(--font-sans)',
        padding: '2rem',
        textAlign: 'center',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '64px',
          height: '64px',
          borderRadius: '50%',
          backgroundColor: 'var(--color-danger-muted)',
        }}
      >
        <svg
          width="32"
          height="32"
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--color-danger)"
          strokeWidth="1.5"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M12 8v4M12 16h.01" strokeLinecap="round" />
        </svg>
      </div>
      <h2
        style={{
          fontSize: 'var(--text-xl)',
          fontWeight: 'var(--font-semibold)',
          margin: 0,
        }}
      >
        Something went wrong
      </h2>
      <p
        style={{
          color: 'var(--color-text-secondary)',
          fontSize: 'var(--text-sm)',
          maxWidth: '400px',
          margin: 0,
        }}
      >
        {process.env.NODE_ENV === 'development' ? (error?.message || 'An unexpected error occurred.') : 'An unexpected error occurred.'}
      </p>
      <button
        onClick={() => reset()}
        style={{
          padding: '0.625rem 1.5rem',
          backgroundColor: 'var(--color-primary)',
          color: 'var(--color-primary-text)',
          border: 'none',
          borderRadius: 'var(--radius-md)',
          fontSize: 'var(--text-sm)',
          fontWeight: 'var(--font-medium)',
          cursor: 'pointer',
          marginTop: '0.5rem',
        }}
      >
        Try again
      </button>
    </div>
  );
}
