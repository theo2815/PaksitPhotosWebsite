'use client';

import { Button } from '@/components/ui';

export default function DashboardError({ error, reset }) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '1rem',
        padding: '4rem 2rem',
        textAlign: 'center',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '56px',
          height: '56px',
          borderRadius: 'var(--radius-full)',
          backgroundColor: 'var(--color-danger-muted)',
        }}
      >
        <svg
          width="28"
          height="28"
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
          fontSize: 'var(--text-lg)',
          fontWeight: 'var(--font-semibold)',
          color: 'var(--color-text)',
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
          lineHeight: 'var(--leading-relaxed)',
        }}
      >
        {process.env.NODE_ENV === 'development' ? (error?.message || 'An error occurred while loading this section.') : 'An error occurred while loading this section.'}
      </p>
      <Button variant="primary" size="md" onClick={() => reset()}>
        Try Again
      </Button>
    </div>
  );
}
