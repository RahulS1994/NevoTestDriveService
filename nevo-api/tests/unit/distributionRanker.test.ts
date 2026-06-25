import { describe, it, expect } from 'vitest';
import { rankVehicles, defaultUtilisationScore, type RankingContext, type ScoringFn } from '../../app/services/distributionRanker.js';
import type { VehicleWithLoad } from '../../app/repositories/ReservationRepository.js';

// 2026-07-07 is a Tuesday. Mon–Fri vehicles have exactly 10 operating days
// in any 14-day window regardless of which day it starts on.
const WINDOW_START = new Date('2026-07-07T00:00:00Z');

function makeVehicle(overrides: Partial<VehicleWithLoad> & { id: string }): VehicleWithLoad {
  return {
    id: overrides.id,
    type: 'tesla_model3',
    location: 'dublin',
    availableDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
    availableFromTime: '07:00',
    availableToTime: '17:00',
    minimumMinutesBetweenBookings: 15,
    bookedMinutes: 0,
    bookingCount: 0,
    ...overrides,
  };
}

function makeContext(overrides?: Partial<RankingContext>): RankingContext {
  return {
    windowStart: WINDOW_START,
    windowDays: 14,
    slotGranularityMinutes: 15,
    ...overrides,
  };
}

describe('rankVehicles', () => {
  it('empty input returns empty array', () => {
    expect(rankVehicles([], makeContext())).toEqual([]);
  });

  it('single vehicle is returned unchanged', () => {
    const v = makeVehicle({ id: 'tesla_test' });
    const result = rankVehicles([v], makeContext());
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('tesla_test');
  });

  it('smaller operating window means lower gross capacity and higher utilisation', () => {
    // vehicleA: 07:00–17:00 = 600 min/day × 10 days = 6000 gross
    //   bookedMinutes=90, bookingCount=2, buffer=15 → bufferOverhead=30
    //   totalConsumed=120, util=120/6000=0.02
    // vehicleB: 09:00–15:00 = 360 min/day × 10 days = 3600 gross
    //   totalConsumed=120, util=120/3600≈0.033
    const vehicleA = makeVehicle({ id: 'a', availableFromTime: '07:00', availableToTime: '17:00', bookedMinutes: 90, bookingCount: 2 });
    const vehicleB = makeVehicle({ id: 'b', availableFromTime: '09:00', availableToTime: '15:00', bookedMinutes: 90, bookingCount: 2 });

    const result = rankVehicles([vehicleA, vehicleB], makeContext());

    expect(result[0].id).toBe('a');
    expect(result[1].id).toBe('b');
  });

  it('fewer available days means lower gross capacity and higher utilisation', () => {
    // vehicleA: Mon–Fri → 10 days × 600min = 6000, util=120/6000=0.02
    // vehicleB: Fri/Sat/Sun → 6 days × 360min = 2160, util=120/2160≈0.056
    const vehicleA = makeVehicle({ id: 'a', availableDays: ['mon', 'tue', 'wed', 'thu', 'fri'], bookedMinutes: 90, bookingCount: 2 });
    const vehicleB = makeVehicle({ id: 'b', availableDays: ['fri', 'sat', 'sun'], availableFromTime: '09:00', availableToTime: '15:00', bookedMinutes: 90, bookingCount: 2 });

    const result = rankVehicles([vehicleA, vehicleB], makeContext());

    expect(result[0].id).toBe('a');
    expect(result[1].id).toBe('b');
  });

  it('higher buffer adds more overhead, increasing utilisation', () => {
    // vehicleA: buffer=15, roundedBuffer=15, bufferOverhead=2×15=30, totalConsumed=120, util=0.02
    // vehicleB: buffer=30, roundedBuffer=30, bufferOverhead=2×30=60, totalConsumed=150, util=0.025
    const vehicleA = makeVehicle({ id: 'a', minimumMinutesBetweenBookings: 15, bookedMinutes: 90, bookingCount: 2 });
    const vehicleB = makeVehicle({ id: 'b', minimumMinutesBetweenBookings: 30, bookedMinutes: 90, bookingCount: 2 });

    const result = rankVehicles([vehicleA, vehicleB], makeContext());

    expect(result[0].id).toBe('a');
    expect(result[1].id).toBe('b');
  });

  it('buffer rounds up to slot granularity boundary', () => {
    // vehicleA: buffer=10, granularity=15 → roundedBuffer=ceil(10/15)×15=15, bufferOverhead=30, util=120/6000=0.02
    // vehicleB: buffer=20, granularity=15 → roundedBuffer=ceil(20/15)×15=30, bufferOverhead=60, util=150/6000=0.025
    const vehicleA = makeVehicle({ id: 'a', minimumMinutesBetweenBookings: 10, bookedMinutes: 90, bookingCount: 2 });
    const vehicleB = makeVehicle({ id: 'b', minimumMinutesBetweenBookings: 20, bookedMinutes: 90, bookingCount: 2 });

    const result = rankVehicles([vehicleA, vehicleB], makeContext());

    expect(result[0].id).toBe('a');
    expect(result[1].id).toBe('b');
  });

  it('minutes-based scoring accounts for booking duration, not just count', () => {
    // vehicleA: 1 booking × 45min → bookedMinutes=45, bufferOverhead=15, totalConsumed=60, util=0.01
    // vehicleB: 2 bookings × 45min → bookedMinutes=90, bufferOverhead=30, totalConsumed=120, util=0.02
    // Even though A has fewer bookings, the minutes correctly show A is less loaded
    const vehicleA = makeVehicle({ id: 'a', bookedMinutes: 45, bookingCount: 1 });
    const vehicleB = makeVehicle({ id: 'b', bookedMinutes: 90, bookingCount: 2 });

    const result = rankVehicles([vehicleA, vehicleB], makeContext());

    expect(result[0].id).toBe('a');
    expect(result[1].id).toBe('b');
  });

  it('vehicle available on partial days has proportionally lower gross capacity', () => {
    // windowStart = 2026-07-07 (Tuesday)
    // vehicleA: ['mon','wed','fri'] → Mon(13,20) + Wed(9,16) + Fri(11,18) = 6 days × 600 = 3600
    //   totalConsumed=120, util=120/3600=0.033
    // vehicleB: ['mon','tue','wed','thu','fri'] → 10 × 600 = 6000, util=0.02
    const vehicleA = makeVehicle({ id: 'a', availableDays: ['mon', 'wed', 'fri'], bookedMinutes: 90, bookingCount: 2 });
    const vehicleB = makeVehicle({ id: 'b', availableDays: ['mon', 'tue', 'wed', 'thu', 'fri'], bookedMinutes: 90, bookingCount: 2 });

    const result = rankVehicles([vehicleA, vehicleB], makeContext());

    expect(result[0].id).toBe('b');
    expect(result[1].id).toBe('a');
  });

  it('zero bookings → all utilisation 0, tiebreak by id ascending', () => {
    const vehicles = [
      makeVehicle({ id: 'tesla_1003' }),
      makeVehicle({ id: 'tesla_1001' }),
      makeVehicle({ id: 'tesla_1002' }),
    ];

    const result = rankVehicles(vehicles, makeContext());

    expect(result.map(v => v.id)).toEqual(['tesla_1001', 'tesla_1002', 'tesla_1003']);
  });

  it('equal utilisation tiebreak on id ascending', () => {
    // Both same util=0.02, tiebreak by id
    const vehicleZ = makeVehicle({ id: 'tesla_z', bookedMinutes: 90, bookingCount: 2 });
    const vehicleA = makeVehicle({ id: 'tesla_a', bookedMinutes: 90, bookingCount: 2 });

    const result = rankVehicles([vehicleZ, vehicleA], makeContext());

    expect(result[0].id).toBe('tesla_a');
    expect(result[1].id).toBe('tesla_z');
  });

  it('vehicle with no available days gets Infinity score and ranks last', () => {
    // vehicleA: availableDays=[] → grossAvailable=0 → Infinity
    // vehicleB: normal → util=0.02
    const vehicleA = makeVehicle({ id: 'a', availableDays: [], bookedMinutes: 90, bookingCount: 2 });
    const vehicleB = makeVehicle({ id: 'b', bookedMinutes: 90, bookingCount: 2 });

    const result = rankVehicles([vehicleA, vehicleB], makeContext());

    expect(result[0].id).toBe('b');
    expect(result[1].id).toBe('a');
  });

  it('custom ScoringFn injection overrides default ranking', () => {
    const vehicleA = makeVehicle({ id: 'a' });
    const vehicleB = makeVehicle({ id: 'b' });

    const customFn: ScoringFn = (vehicle) => (vehicle.id === 'a' ? 0 : 1);

    // Pass [vehicleB, vehicleA] — customFn should sort A first regardless of input order
    const result = rankVehicles([vehicleB, vehicleA], makeContext(), customFn);

    expect(result[0].id).toBe('a');
    expect(result[1].id).toBe('b');
  });

  it('windowDays is respected — 7-day window halves gross available minutes vs 14-day', () => {
    // windowDays=7 from 2026-07-07 (Tue): Tue,Wed,Thu,Fri,Sat,Sun,Mon = 5 Mon–Fri days
    // grossAvailable = 5 × 600 = 3000 (not 6000)
    const vehicleA = makeVehicle({ id: 'a', bookedMinutes: 90, bookingCount: 2 });
    const vehicleB = makeVehicle({ id: 'b', bookedMinutes: 90, bookingCount: 2 });

    const context7 = makeContext({ windowDays: 7 });

    // Both identical → tiebreak by id, util=120/3000=0.04 each
    const result = rankVehicles([vehicleB, vehicleA], context7);
    expect(result[0].id).toBe('a');
    expect(result[1].id).toBe('b');

    // Verify util is 0.04 (gross=3000) not 0.02 (gross=6000)
    const score = defaultUtilisationScore(vehicleA, context7, { grossAvailableMinutes: 3000 });
    expect(score).toBeCloseTo(0.04, 5);
  });

  it('windowDays=10 (non-multiple of 7) — counts 8 Mon–Fri days from a Tuesday start', () => {
    // windowStart=2026-07-07 (Tue), windowDays=10
    // Days: Tue,Wed,Thu,Fri,Sat,Sun,Mon,Tue,Wed,Thu → Mon–Fri: 8 days
    // gross = 8 × 600 = 4800, totalConsumed=120, score=120/4800=0.025
    const v = makeVehicle({ id: 'a', bookedMinutes: 90, bookingCount: 2 });
    const context10 = makeContext({ windowDays: 10 });

    const score = defaultUtilisationScore(v, context10, { grossAvailableMinutes: 4800 });
    expect(score).toBeCloseTo(0.025, 5);

    // Ranking still works — tiebreak by id when scores are equal
    const vB = makeVehicle({ id: 'b', bookedMinutes: 90, bookingCount: 2 });
    const result = rankVehicles([vB, v], context10);
    expect(result[0].id).toBe('a');
    expect(result[1].id).toBe('b');
  });

  it('windowDays=5 (non-multiple of 7) — 4 Mon–Fri days, Saturday excluded', () => {
    // windowStart=2026-07-07 (Tue), windowDays=5
    // Days: Tue,Wed,Thu,Fri,Sat → Mon–Fri: Tue,Wed,Thu,Fri = 4 days (Sat excluded)
    // gross = 4 × 600 = 2400, totalConsumed=120, score=120/2400=0.05
    const v = makeVehicle({ id: 'a', bookedMinutes: 90, bookingCount: 2 });
    const context5 = makeContext({ windowDays: 5 });

    const score = defaultUtilisationScore(v, context5, { grossAvailableMinutes: 2400 });
    expect(score).toBeCloseTo(0.05, 5);
  });

  it('non-multiple-of-7 window breaks day-of-week symmetry — Tuesday-only vehicle outranks Monday-only', () => {
    // windowStart=2026-07-07 (Tue), windowDays=10
    // Tue appears on days 0 and 7 → gross=2×600=1200, util=120/1200=0.1
    // Mon appears on day 6 only  → gross=1×600=600,  util=120/600=0.2
    // With windowDays=14 both days appear exactly twice → same util → tiebreak by id
    const vehicleA = makeVehicle({ id: 'a', availableDays: ['tue'], bookedMinutes: 90, bookingCount: 2 });
    const vehicleB = makeVehicle({ id: 'b', availableDays: ['mon'], bookedMinutes: 90, bookingCount: 2 });
    const context10 = makeContext({ windowDays: 10 });

    const result10 = rankVehicles([vehicleB, vehicleA], context10);
    expect(result10[0].id).toBe('a'); // lower util (0.1 < 0.2) — not just tiebreak
    expect(result10[1].id).toBe('b');

    // Contrast: with windowDays=14 both have 2 matching days → equal util → tiebreak by id only
    const result14 = rankVehicles([vehicleB, vehicleA], makeContext({ windowDays: 14 }));
    expect(result14[0].id).toBe('a'); // tiebreak only — 'a' < 'b'
    expect(result14[1].id).toBe('b');
  });

  it('fractional booked minutes are handled correctly in float comparison', () => {
    // vehicleA: bookedMinutes=90.5, bookingCount=1, buffer=15
    //   bufferOverhead=15, totalConsumed=105.5, util=105.5/6000≈0.01758
    // vehicleB: util=0.02 (120/6000)
    const vehicleA = makeVehicle({ id: 'a', bookedMinutes: 90.5, bookingCount: 1 });
    const vehicleB = makeVehicle({ id: 'b', bookedMinutes: 90, bookingCount: 2 });

    const result = rankVehicles([vehicleB, vehicleA], makeContext());

    expect(result[0].id).toBe('a');
    expect(result[1].id).toBe('b');
  });
});
