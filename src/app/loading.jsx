import { Spinner } from '@/components/ui';

export default function Loading() {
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
      }}
    >
      <Spinner size="lg" />
    </div>
  );
}
