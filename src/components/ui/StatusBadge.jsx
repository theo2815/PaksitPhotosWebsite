import styles from './StatusBadge.module.css';

const STATUS_MAP = {
  draft: 'draft',
  active: 'active',
  archived: 'archived',
  pending: 'pending',
  processing: 'processing',
  done: 'done',
  failed: 'failed',
};

export default function StatusBadge({ status, size = 'md' }) {
  const variant = STATUS_MAP[status] || 'draft';

  return (
    <span className={`${styles.badge} ${styles[variant]} ${styles[size]}`}>
      {status}
    </span>
  );
}
