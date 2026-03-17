import Button from './Button';
import styles from './EmptyState.module.css';

export default function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
}) {
  return (
    <div className={styles.wrapper}>
      {icon && (
        <div className={styles.iconWrapper}>
          <div className={styles.iconCircle}>{icon}</div>
        </div>
      )}
      {title && <h3 className={styles.title}>{title}</h3>}
      {description && <p className={styles.description}>{description}</p>}
      {(action || secondaryAction) && (
        <div className={styles.actions}>
          {action && (
            <Button variant="primary" size="md" onClick={action.onClick}>
              {action.label}
            </Button>
          )}
          {secondaryAction && (
            <button className={styles.secondaryAction} onClick={secondaryAction.onClick}>
              {secondaryAction.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
