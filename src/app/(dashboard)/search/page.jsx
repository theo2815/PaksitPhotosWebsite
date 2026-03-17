'use client';

import { EmptyState } from '@/components/ui';

export default function SearchPage() {
  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      gap: 'var(--space-xl)',
      height: '100%',
    }}>
      <header>
        <h2 style={{ marginBottom: 'var(--space-xs)' }}>Face Search</h2>
        <p style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--text-sm)' }}>
          Search for runners using facial recognition
        </p>
      </header>

      <div style={{
        flex: 1,
        backgroundColor: 'var(--color-surface)',
        borderRadius: 'var(--radius-xl)',
        border: '1px dashed var(--color-border)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '400px',
      }}>
        <EmptyState
          icon={
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          }
          title="Coming Soon"
          description="Face search functionality will be available in Phase 3."
        />
      </div>
    </div>
  );
}
