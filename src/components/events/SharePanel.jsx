'use client';

import { useMemo, useState } from 'react';
import { Button, Input, ConfirmDialog } from '@/components/ui';
import { eventService } from '@/services/eventService';
import styles from './SharePanel.module.css';

function buildShareUrl(token) {
  if (!token) return '';
  const base = (typeof window !== 'undefined' && window.location.origin)
    || process.env.NEXT_PUBLIC_APP_URL
    || '';
  return `${base}/share/${token}`;
}

function toDateInputValue(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  // YYYY-MM-DD for <input type="date">
  return d.toISOString().slice(0, 10);
}

export default function SharePanel({ event, onChange, showToast }) {
  const [savingToggle, setSavingToggle] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [clearPasscode, setClearPasscode] = useState(false);
  const [expiresAt, setExpiresAt] = useState(toDateInputValue(event.share_expires_at));

  const shareUrl = useMemo(() => buildShareUrl(event.share_token), [event.share_token]);
  const isPublic = !!event.is_public;
  const hasPasscode = !!event.share_passcode_hash;
  const expiresLabel = event.share_expires_at
    ? new Date(event.share_expires_at).toLocaleDateString()
    : null;

  const handleTogglePublic = async () => {
    setSavingToggle(true);
    const { data, error } = await eventService.updateShareSettings(event.id, {
      is_public: !isPublic,
    });
    setSavingToggle(false);
    if (error) {
      showToast({ type: 'error', message: error.message });
      return;
    }
    onChange(data);
    showToast({
      type: 'success',
      message: data.is_public ? 'Event is now publicly shareable' : 'Public sharing disabled',
    });
  };

  const handleCopy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast({ type: 'success', message: 'Share link copied' });
    } catch {
      showToast({ type: 'error', message: 'Could not copy link' });
    }
  };

  const handleSaveSettings = async () => {
    const payload = {};

    // Expiry: empty string clears
    if (expiresAt) {
      payload.share_expires_at = new Date(`${expiresAt}T23:59:59`).toISOString();
    } else if (event.share_expires_at) {
      payload.share_expires_at = null;
    }

    if (clearPasscode) {
      payload.passcode = '';
    } else if (passcode) {
      if (passcode.length < 8) {
        showToast({ type: 'error', message: 'Passcode must be at least 8 characters' });
        return;
      }
      payload.passcode = passcode;
    }

    if (Object.keys(payload).length === 0) {
      setShowSettings(false);
      return;
    }

    setSavingSettings(true);
    const { data, error } = await eventService.updateShareSettings(event.id, payload);
    setSavingSettings(false);
    if (error) {
      showToast({ type: 'error', message: error.message });
      return;
    }
    onChange(data);
    setPasscode('');
    setClearPasscode(false);
    setShowSettings(false);
    showToast({ type: 'success', message: 'Share settings updated' });
  };

  const handleRotate = async () => {
    setConfirmRotate(false);
    setRotating(true);
    const { data, error } = await eventService.rotateShareToken(event.id);
    setRotating(false);
    if (error) {
      showToast({ type: 'error', message: error.message });
      return;
    }
    onChange({ ...event, share_token: data.share_token });
    showToast({ type: 'success', message: 'Share link rotated. Old link no longer works.' });
  };

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <h2 className={styles.title}>Share with customers</h2>
          <p className={styles.subtitle}>
            {isPublic
              ? 'Anyone with the link can view this event and run face search.'
              : 'Public sharing is off. Customers cannot see this event.'}
          </p>
        </div>
        <label className={styles.switch}>
          <input
            type="checkbox"
            checked={isPublic}
            disabled={savingToggle}
            onChange={handleTogglePublic}
            aria-label="Toggle public sharing"
          />
          <span className={styles.slider} />
          <span className={styles.switchLabel}>{isPublic ? 'Public' : 'Disabled'}</span>
        </label>
      </div>

      {isPublic && event.share_token && (
        <div className={styles.body}>
          <div className={styles.urlRow}>
            <input
              type="text"
              readOnly
              value={shareUrl}
              className={styles.urlField}
              onFocus={(e) => e.target.select()}
              aria-label="Share URL"
            />
            <Button variant="primary" size="sm" onClick={handleCopy}>
              Copy
            </Button>
          </div>

          <div className={styles.metaRow}>
            <span className={styles.metaItem}>
              Passcode: <strong>{hasPasscode ? 'Required' : 'None'}</strong>
            </span>
            <span className={styles.metaItem}>
              Expires: <strong>{expiresLabel || 'Never'}</strong>
            </span>
          </div>

          <div className={styles.actions}>
            <Button variant="outline" size="sm" onClick={() => setShowSettings((v) => !v)}>
              {showSettings ? 'Hide settings' : 'Edit settings'}
            </Button>
            <Button
              variant="dangerGhost"
              size="sm"
              onClick={() => setConfirmRotate(true)}
              loading={rotating}
            >
              Rotate link
            </Button>
          </div>

          {showSettings && (
            <div className={styles.settings}>
              <Input
                label="Expiry date (optional)"
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                disabled={savingSettings}
              />
              <Input
                label={hasPasscode ? 'Change passcode' : 'Add passcode (optional)'}
                type="password"
                placeholder={hasPasscode ? 'Leave blank to keep existing' : 'Min 8 characters'}
                value={passcode}
                onChange={(e) => {
                  setPasscode(e.target.value);
                  if (e.target.value) setClearPasscode(false);
                }}
                disabled={savingSettings || clearPasscode}
              />
              {hasPasscode && (
                <label className={styles.clearRow}>
                  <input
                    type="checkbox"
                    checked={clearPasscode}
                    onChange={(e) => {
                      setClearPasscode(e.target.checked);
                      if (e.target.checked) setPasscode('');
                    }}
                    disabled={savingSettings}
                  />
                  Remove passcode
                </label>
              )}
              <div className={styles.settingsActions}>
                <Button variant="secondary" size="sm" onClick={() => setShowSettings(false)} disabled={savingSettings}>
                  Cancel
                </Button>
                <Button variant="primary" size="sm" onClick={handleSaveSettings} loading={savingSettings}>
                  Save
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmRotate}
        onClose={() => setConfirmRotate(false)}
        onConfirm={handleRotate}
        title="Rotate share link"
        message="The current link will stop working immediately. A new link will be generated. Continue?"
        confirmText="Rotate"
        variant="danger"
        loading={rotating}
      />
    </div>
  );
}
