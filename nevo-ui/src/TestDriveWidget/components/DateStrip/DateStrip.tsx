import { useRef, useState, useEffect } from 'react';
import styles from './DateStrip.module.css';

interface DateStripProps {
  selectedDate: string | null;
  onSelectDate: (date: string) => void;
  accentColor?: string;
}

function generateDates(): string[] {
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: 14 }, (_, i) => {
    return new Date(todayUtc + i * 86_400_000).toISOString().slice(0, 10);
  });
}

export function DateStrip({ selectedDate, onSelectDate, accentColor }: DateStripProps) {
  const [dates, setDates] = useState(generateDates);

  // Refresh the date list at the next UTC midnight so a long-lived tab stays correct
  useEffect(() => {
    const now = new Date();
    const msUntilMidnightUtc = 86_400_000 - (now.getTime() % 86_400_000);
    const timer = setTimeout(() => setDates(generateDates()), msUntilMidnightUtc);
    return () => clearTimeout(timer);
  }, [dates]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateArrows = () => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 1);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  };

  useEffect(() => {
    updateArrows();
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(updateArrows);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div className={styles.wrapper}>
      <button
        className={`${styles.arrow} ${styles.arrowLeft}${!canScrollLeft ? ` ${styles.arrowHidden}` : ''}`}
        onClick={() => scrollRef.current?.scrollBy({ left: -160, behavior: 'smooth' })}
        aria-label="Scroll dates left"
        tabIndex={-1}
      >
        ‹
      </button>

      <div
        ref={scrollRef}
        className={styles.strip}
        data-testid="date-strip"
        onScroll={updateArrows}
      >
        {dates.map((date) => {
          // Use noon UTC to avoid midnight DST boundary issues when calling toLocaleDateString
          const display = new Date(`${date}T12:00:00Z`);
          const dayName = display.toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' });
          const dayNum = display.getUTCDate();
          const isSelected = date === selectedDate;
          return (
            <button
              key={date}
              data-testid={`date-btn-${date}`}
              className={`${styles.dateBtn} ${isSelected ? styles.selected : ''}`}
              style={isSelected && accentColor ? { backgroundColor: accentColor, borderColor: accentColor } : undefined}
              onClick={() => onSelectDate(date)}
              aria-pressed={isSelected}
            >
              <span className={styles.dayName}>{dayName}</span>
              <span className={styles.dayNum}>{dayNum}</span>
            </button>
          );
        })}
      </div>

      <button
        className={`${styles.arrow} ${styles.arrowRight}${!canScrollRight ? ` ${styles.arrowHidden}` : ''}`}
        onClick={() => scrollRef.current?.scrollBy({ left: 160, behavior: 'smooth' })}
        aria-label="Scroll dates right"
        tabIndex={-1}
      >
        ›
      </button>
    </div>
  );
}
