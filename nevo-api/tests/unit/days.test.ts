import { describe, it, expect } from 'vitest';
import { getDayKey } from '../../app/services/days.js';

describe('getDayKey', () => {
  it('returns sun for Sunday', () => {
    expect(getDayKey(new Date('2027-03-14T00:00:00Z'))).toBe('sun');
  });

  it('returns mon for Monday', () => {
    expect(getDayKey(new Date('2027-03-15T00:00:00Z'))).toBe('mon');
  });

  it('returns tue for Tuesday', () => {
    expect(getDayKey(new Date('2027-03-16T00:00:00Z'))).toBe('tue');
  });

  it('returns wed for Wednesday', () => {
    expect(getDayKey(new Date('2027-03-17T00:00:00Z'))).toBe('wed');
  });

  it('returns thu for Thursday — not thur', () => {
    expect(getDayKey(new Date('2027-03-18T00:00:00Z'))).toBe('thu');
  });

  it('returns fri for Friday', () => {
    expect(getDayKey(new Date('2027-03-19T00:00:00Z'))).toBe('fri');
  });

  it('returns sat for Saturday', () => {
    expect(getDayKey(new Date('2027-03-20T00:00:00Z'))).toBe('sat');
  });

  it('uses UTC day — Thu 23:00 UTC is still thu, not fri', () => {
    // 2027-03-18T23:00:00Z is Thursday in UTC, Friday at 00:00 in UTC+1
    expect(getDayKey(new Date('2027-03-18T23:00:00Z'))).toBe('thu');
  });
});
