import { useRef, useState, useEffect } from 'react';
import type { SlotInfo } from '../../types.js';
import styles from './SlotGrid.module.css';

interface SlotGridProps {
  slots: SlotInfo[];
  selectedTime: string | null;
  isLoading: boolean;
  onSelectSlot: (time: string) => void;
  accentColor?: string;
}

export function SlotGrid({
  slots,
  selectedTime,
  isLoading,
  onSelectSlot,
  accentColor,
}: SlotGridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollUp, setCanScrollUp] = useState(false);
  const [canScrollDown, setCanScrollDown] = useState(false);

  const updateArrows = () => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollUp(el.scrollTop > 1);
    setCanScrollDown(el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  };

  useEffect(() => {
    updateArrows();
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(updateArrows);
    ro.observe(el);
    return () => ro.disconnect();
  }, [slots]);

  if (isLoading) {
    return (
      <div className={styles.scrollWrapper} data-testid="slot-grid-skeleton">
        <div className={styles.grid}>
          {Array.from({ length: 12 }, (_, i) => (
            <div key={i} className={styles.skeleton} />
          ))}
        </div>
      </div>
    );
  }

  if (slots.length === 0) {
    return <p className={styles.empty}>No times available for this date.</p>;
  }

  return (
    <>
      <div className={styles.slotContainer}>
        <button
          className={`${styles.scrollArrow} ${styles.scrollArrowUp}${!canScrollUp ? ` ${styles.arrowHidden}` : ''}`}
          onClick={() => scrollRef.current?.scrollBy({ top: -120, behavior: 'smooth' })}
          aria-label="Scroll slots up"
          tabIndex={-1}
        >
          ▲
        </button>

        <div
          ref={scrollRef}
          className={styles.scrollWrapper}
          onScroll={updateArrows}
        >
          <div className={styles.grid}>
            {slots.map((slot) => {
              const isSelected = slot.time === selectedTime;
              return (
                <button
                  key={slot.time}
                  data-testid={`slot-btn-${slot.time}`}
                  className={`${styles.slotBtn} ${isSelected ? styles.selected : ''} ${!slot.available ? styles.unavailable : ''}`}
                  style={isSelected && accentColor ? { backgroundColor: accentColor, borderColor: accentColor } : undefined}
                  onClick={() => slot.available && onSelectSlot(slot.time)}
                  disabled={!slot.available}
                  aria-pressed={isSelected}
                >
                  {slot.time}
                </button>
              );
            })}
          </div>
        </div>

        <button
          className={`${styles.scrollArrow} ${styles.scrollArrowDown}${!canScrollDown ? ` ${styles.arrowHidden}` : ''}`}
          onClick={() => scrollRef.current?.scrollBy({ top: 120, behavior: 'smooth' })}
          aria-label="Scroll slots down"
          tabIndex={-1}
        >
          ▼
        </button>
      </div>
      <p className={styles.tzLabel}>All times shown in UTC</p>
    </>
  );
}
