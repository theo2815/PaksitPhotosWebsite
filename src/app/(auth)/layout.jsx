import { AuthProvider } from '@/providers/AuthProvider';

export default function AuthLayout({ children }) {
  // We use the root AuthProvider now, so this layout just needs to render children
  // without the dashboard shell (header/sidebar).
  return (
    <main>
      {children}
    </main>
  );
}
