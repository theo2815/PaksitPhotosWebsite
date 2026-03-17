'use client';

import { useAuth } from '@/hooks/useAuth';
import { Header } from '@/components/layout';
import styles from './layout.module.css';

export default function DashboardLayout({ children }) {
  const { user } = useAuth();

  if (!user) return null;

  return (
    <div className={styles.container}>
      <Header />
      <main className={styles.mainContent}>
        {children}
      </main>
    </div>
  );
}
