import { useState } from 'react';
import type { CustomerDetails } from '../../types.js';
import styles from './DetailsForm.module.css';

interface DetailsFormProps {
  selectedDate: string;
  selectedTime: string;
  durationMins: number;
  onSubmit: (details: CustomerDetails) => void;
  onBack: () => void;
  isSubmitting: boolean;
  accentColor?: string;
}

function formatDisplayTime(dateStr: string, timeStr: string): string {
  return (
    new Date(`${dateStr}T${timeStr}:00Z`).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'UTC',
    }) + ' UTC'
  );
}

function formatDisplayDate(dateStr: string): string {
  return new Date(`${dateStr}T12:00:00Z`).toLocaleDateString('en', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function DetailsForm({
  selectedDate,
  selectedTime,
  durationMins,
  onSubmit,
  onBack,
  isSubmitting,
  accentColor,
}: DetailsFormProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

  function validate(): boolean {
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = 'Name is required';
    if (!email.trim()) next.email = 'Email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) next.email = 'Enter a valid email';
    if (!phone.trim()) next.phone = 'Phone is required';
    else if (!E164_PATTERN.test(phone.trim()))
      next.phone = 'Enter phone in international format, e.g. +353851234567';
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validate()) return;
    onSubmit({ customerName: name.trim(), customerEmail: email.trim(), customerPhone: phone.trim() });
  }

  const accent = accentColor || 'var(--accent, #0070f3)';

  return (
    <form className={styles.form} onSubmit={handleSubmit} noValidate>
      <div className={styles.summary}>
        <span className={styles.summaryDate}>{formatDisplayDate(selectedDate)}</span>
        <span className={styles.summaryTime}>{formatDisplayTime(selectedDate, selectedTime)}</span>
      </div>

      <p className={styles.duration}>Duration: {durationMins} minutes</p>

      <div className={styles.field}>
        <label htmlFor="tdw-name">Full name</label>
        <input
          id="tdw-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={isSubmitting}
          className={`${styles.input} ${errors.name ? styles.inputError : ''}`}
          autoComplete="name"
        />
        {errors.name && <span className={styles.error}>{errors.name}</span>}
      </div>

      <div className={styles.field}>
        <label htmlFor="tdw-email">Email</label>
        <input
          id="tdw-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={isSubmitting}
          className={`${styles.input} ${errors.email ? styles.inputError : ''}`}
          autoComplete="email"
        />
        {errors.email && <span className={styles.error}>{errors.email}</span>}
      </div>

      <div className={styles.field}>
        <label htmlFor="tdw-phone">Phone (e.g. +353851234567)</label>
        <input
          id="tdw-phone"
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          disabled={isSubmitting}
          className={`${styles.input} ${errors.phone ? styles.inputError : ''}`}
          autoComplete="tel"
        />
        {errors.phone && <span className={styles.error}>{errors.phone}</span>}
      </div>

      <div className={styles.actions}>
        <button
          type="button"
          className={styles.backBtn}
          onClick={onBack}
          disabled={isSubmitting}
        >
          Back
        </button>
        <button
          type="submit"
          className={styles.submitBtn}
          style={{ backgroundColor: accent, borderColor: accent }}
          disabled={isSubmitting}
        >
          {isSubmitting ? (
            <>
              <span className={styles.spinner} aria-hidden="true" />
              Confirming…
            </>
          ) : (
            'Confirm booking'
          )}
        </button>
      </div>
    </form>
  );
}
