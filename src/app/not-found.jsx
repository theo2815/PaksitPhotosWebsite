import Link from 'next/link';

export default function NotFound() {
  return (
    <div style={{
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
    }}>
      <span style={{
        fontSize: '4rem',
        fontWeight: '700',
        background: 'linear-gradient(135deg, var(--color-primary), var(--color-secondary))',
        WebkitBackgroundClip: 'text',
        WebkitTextFillColor: 'transparent',
        lineHeight: 1,
      }}>
        404
      </span>
      <h1 style={{ fontSize: 'var(--text-xl)', fontWeight: 'var(--font-semibold)' }}>
        Page Not Found
      </h1>
      <p style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--text-sm)' }}>
        The page you are looking for does not exist.
      </p>
      <Link
        href="/events"
        style={{
          padding: '0.5rem 1.25rem',
          backgroundColor: 'var(--color-primary)',
          color: 'var(--color-primary-text)',
          borderRadius: 'var(--radius-md)',
          fontSize: 'var(--text-sm)',
          fontWeight: 'var(--font-medium)',
          textDecoration: 'none',
          marginTop: '0.5rem',
        }}
      >
        Go to Dashboard
      </Link>
    </div>
  );
}
