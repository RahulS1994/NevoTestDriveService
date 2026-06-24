import { addDays } from 'date-fns';
import { getDayKey } from './days.js';
import type { VehicleWithLoad } from '../repositories/ReservationRepository.js';
import type { Vehicle } from '../models/index.js';

export interface RankingContext {
  windowStart:            Date;
  windowDays:             number;
  slotGranularityMinutes: number;
}

/**
 * Scoring function type — injectable for extensibility.
 *
 * Default implementation = minutes-based utilisation rate.
 *
 * Future parameters (vehicle age, maintenance schedule,
 * customer preference, geographic proximity) can be
 * incorporated by passing a different ScoringFn to
 * rankVehicles. The interface does not change.
 *
 * Window size is configurable via RankingContext.windowDays.
 * Currently 14 (matches booking horizon — DateStrip shows
 * 14 days, no reservations exist beyond this window).
 * If booking horizon changes, set windowDays accordingly —
 * a one-line change at the call site.
 */
export type ScoringFn = (
  vehicle:  VehicleWithLoad,
  context:  RankingContext,
  computed: { grossAvailableMinutes: number }
) => number;

/**
 * Default scoring — minutes-based utilisation rate.
 *
 * utilisation = totalConsumed / grossAvailableMinutes
 *
 * totalConsumed = bookedMinutes + bufferOverhead
 * bufferOverhead = bookingCount × roundedBuffer
 *
 * Why include buffer overhead:
 *   Each booking consumes its duration PLUS a gap that
 *   cannot be reused. A 30-min buffer vehicle is more
 *   loaded than a 15-min buffer vehicle for the same
 *   booked minutes. bufferOverhead captures this using
 *   the same rounding formula as bookSlot.
 *
 * Returns Infinity when grossAvailableMinutes = 0
 * (vehicle has no available days in window — defensive,
 * cannot occur in practice since findCandidateVehicles
 * already filters by dayKey).
 */
export const defaultUtilisationScore: ScoringFn = (
  vehicle,
  context,
  { grossAvailableMinutes }
): number => {
  if (grossAvailableMinutes === 0) return Infinity;

  const roundedBuffer = Math.ceil(
    vehicle.minimumMinutesBetweenBookings / context.slotGranularityMinutes
  ) * context.slotGranularityMinutes;

  const bufferOverhead = vehicle.bookingCount * roundedBuffer;
  const totalConsumed  = vehicle.bookedMinutes + bufferOverhead;

  return totalConsumed / grossAvailableMinutes;
};

/**
 * Computes gross available minutes for a vehicle across
 * the window. Pure arithmetic from vehicle data already
 * in memory — no DB query.
 *
 * Enumerates each day in the window exactly — no
 * normalisation needed regardless of window length.
 * 14-day window = exactly 2 of each day-of-week,
 * perfectly symmetric across all vehicles.
 */
function computeGrossAvailableMinutes(
  vehicle:     VehicleWithLoad,
  windowDates: Date[]
): number {
  let total = 0;
  for (const day of windowDates) {
    if (vehicle.availableDays.includes(getDayKey(day))) {
      const [fh, fm] = vehicle.availableFromTime.split(':').map(Number);
      const [th, tm] = vehicle.availableToTime.split(':').map(Number);
      total += (th * 60 + tm) - (fh * 60 + fm);
    }
  }
  return total;
}

/**
 * Ranks vehicles by score ascending (lowest = least loaded).
 * Strips VehicleWithLoad back to Vehicle before returning —
 * callers above candidateSelector see Vehicle[] only.
 *
 * Deterministic tiebreak: vehicle id ascending.
 * Same DB state always produces same vehicle selection.
 */
export function rankVehicles(
  vehicles:  VehicleWithLoad[],
  context:   RankingContext,
  scoringFn: ScoringFn = defaultUtilisationScore
): Vehicle[] {
  if (vehicles.length === 0) return [];
  if (vehicles.length === 1) return [vehicles[0]];

  // Build window dates once — shared across all vehicles
  const windowDates: Date[] = [];
  for (let i = 0; i < context.windowDays; i++) {
    windowDates.push(addDays(context.windowStart, i));
  }

  return vehicles
    .map(vehicle => {
      const grossAvailableMinutes = computeGrossAvailableMinutes(vehicle, windowDates);
      const score = scoringFn(vehicle, context, { grossAvailableMinutes });
      return { vehicle, score };
    })
    .sort((a, b) =>
      a.score !== b.score
        ? a.score - b.score
        : a.vehicle.id.localeCompare(b.vehicle.id)
    )
    .map(({ vehicle }) => vehicle);
}
