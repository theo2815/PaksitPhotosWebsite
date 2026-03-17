'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useAuth } from '@/hooks/useAuth';
import paksitLogo from '@/assets/paksit-logo.jpg';
import styles from './Header.module.css';

export default function Header() {
  const { signOut } = useAuth();

  return (
    <header className={styles.header}>
      <div className={styles.left}>
        <Link href="/events" className={styles.logo}>
          <Image
            src={paksitLogo}
            alt="PaksitPhotos"
            width={32}
            height={32}
            className={styles.logoImage}
            priority
          />
          <span className={styles.logoText}>PaksitPhotos</span>
        </Link>
      </div>

      <div className={styles.right}>
        <button
          className={styles.logoutBtn}
          onClick={signOut}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" />
            <polyline points="16 17 21 12 16 7" />
            <line x1="21" y1="12" x2="9" y2="12" />
          </svg>
          Logout
        </button>
      </div>
    </header>
  );
}
