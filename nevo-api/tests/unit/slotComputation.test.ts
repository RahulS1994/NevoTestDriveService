import { describe, it, expect } from 'vitest';
import { computeSlotKeys } from '../../app/services/slotComputation.js';

const START = new Date('2027-03-15T09:00:00Z');
const END = new Date('2027-03-15T09:45:00Z');

describe('computeSlotKeys', () => {
  it('generates 4 slots for 45-min booking with 15-min buffer at granularity 15', () => {
    const slots = computeSlotKeys(START, END, 15, 15);
    expect(slots).toHaveLength(4);
    expect(slots[0]).toEqual(new Date('2027-03-15T08:45:00Z'));
    expect(slots[3]).toEqual(new Date('2027-03-15T09:30:00Z'));
  });

  it('does not include endTime — half-open interval [lockStart, endTime)', () => {
    const slots = computeSlotKeys(START, END, 15, 15);
    expect(slots.find((s) => s.getTime() === END.getTime())).toBeUndefined();
  });

  it('rounds buffer up: 10 → 15', () => {
    const slots = computeSlotKeys(START, END, 10, 15);
    expect(slots[0]).toEqual(new Date('2027-03-15T08:45:00Z'));
    expect(slots).toHaveLength(4);
  });

  it('rounds buffer up: 20 → 30', () => {
    const slots = computeSlotKeys(START, END, 20, 15);
    expect(slots[0]).toEqual(new Date('2027-03-15T08:30:00Z'));
    expect(slots).toHaveLength(5);
  });

  it('does not round: 15 → 15', () => {
    const slots = computeSlotKeys(START, END, 15, 15);
    expect(slots[0]).toEqual(new Date('2027-03-15T08:45:00Z'));
    expect(slots).toHaveLength(4);
  });

  it('returns slots sorted ascending', () => {
    const slots = computeSlotKeys(START, END, 15, 15);
    for (let i = 1; i < slots.length; i++) {
      expect(slots[i].getTime()).toBeGreaterThan(slots[i - 1].getTime());
    }
  });

  it('zero buffer — lockStart equals startTime, 3 slots', () => {
    const slots = computeSlotKeys(START, END, 0, 15);
    expect(slots).toHaveLength(3);
    expect(slots[0]).toEqual(START);
  });
});
