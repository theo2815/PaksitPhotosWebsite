import { redirect } from 'next/navigation';
import { getSupabaseServerClient, requireSession } from '@/lib/supabase/server';
import { Header } from '@/components/layout';
import styles from './layout.module.css';

export default async function DashboardLayout({ children }) {
  const supabase = await getSupabaseServerClient();
  const user = await requireSession(supabase);
  if (!user) redirect('/login');

  return (
    <div className={styles.container}>
      <Header />
      <main className={styles.mainContent}>
        {children}
      </main>
    </div>
  );
}
