import { addMinutes } from 'date-fns';

// Pre-buffer only: [startTime - roundedBuffer, endTime). See journal.md Decision 1 Addendum 2.
export function computeSlotKeys(
  startTime: Date,
  endTime: Date,
  buffer: number,
  granularity: number
): Date[] {
  // Buffer is a MINIMUM — rounding up only ever enforces a stricter gap.
  const roundedBuffer = Math.ceil(buffer / granularity) * granularity;
  const lockStart = addMinutes(startTime, -roundedBuffer);
  const slots: Date[] = [];
  let cursor = lockStart;
  while (cursor < endTime) {
    slots.push(cursor);
    cursor = addMinutes(cursor, granularity);
  }
  // Ascending order prevents circular waits between concurrent overlapping bookings.
  // See journal.md Decision 1 addendum.
  return slots.sort((a, b) => a.getTime() - b.getTime());
}
