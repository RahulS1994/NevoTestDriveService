import { addMinutes, parseISO } from 'date-fns';
import type { ReservationRepository } from '../repositories/ReservationRepository.js';
import type { Vehicle, Reservation } from '../models/index.js';
import { getDayKey } from './days.js';
import type { Logger } from '../utils/logger.js';

export interface AvailabilityParams {
  location: string;
  vehicleType: string;
  startDateTime: string;
  durationMins: number;
}

export interface SlotInfo {
  time: string;
  available: boolean;
}

export interface AvailabilityResult {
  date: string;
  slots: SlotInfo[];
}

function formatUTCDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function minutesToTimeStr(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export async function checkAvailability(
  params: AvailabilityParams,
  repository: ReservationRepository,
  slotGranularityMinutes: number,
  logger: Logger,
): Promise<AvailabilityResult> {
  const checkStart = Date.now();

  const utcStr = params.startDateTime.endsWith('Z')
    ? params.startDateTime
    : params.startDateTime + 'Z';
  const requestedDate = parseISO(utcStr);
  const dateOnly = formatUTCDate(requestedDate);
  const dayKey = getDayKey(requestedDate);

  const vehicles = await repository.findVehiclesForDay({
    vehicleType: params.vehicleType,
    location: params.location,
    dayKey,
  });

  if (vehicles.length === 0) {
    logger.info({
      event: 'availability.check',
      vehicleType: params.vehicleType,
      location: params.location,
      date: dateOnly,
      durationMins: params.durationMins,
      vehicleCount: 0,
      totalSlots: 0,
      availableSlots: 0,
      durationMs: Date.now() - checkStart,
    }, 'availability check complete');
    return { date: dateOnly, slots: [] };
  }

  const reservations = await repository.findReservationsForDay(
    vehicles.map((v) => v.id),
    dateOnly
  );

  const resByVehicle = new Map<string, Reservation[]>();
  for (const r of reservations) {
    const existing = resByVehicle.get(r.vehicleId) ?? [];
    existing.push(r);
    resByVehicle.set(r.vehicleId, existing);
  }

  const fromMinutes = Math.min(...vehicles.map((v) => timeToMinutes(v.availableFromTime)));
  const toMinutes = Math.max(...vehicles.map((v) => timeToMinutes(v.availableToTime)));

  const latestStart = toMinutes - params.durationMins;
  const slots: SlotInfo[] = [];
  for (let m = fromMinutes; m <= latestStart; m += slotGranularityMinutes) {
    const slotTimeStr = minutesToTimeStr(m);
    const slotStart = new Date(`${dateOnly}T${slotTimeStr}:00Z`);
    const slotEnd = addMinutes(slotStart, params.durationMins);

    const available = vehicles.some((vehicle: Vehicle) => {
      const vFromMin = timeToMinutes(vehicle.availableFromTime);
      const vToMin = timeToMinutes(vehicle.availableToTime);

      if (m < vFromMin || m + params.durationMins > vToMin) return false;

      const roundedBuffer =
        Math.ceil(vehicle.minimumMinutesBetweenBookings / slotGranularityMinutes) *
        slotGranularityMinutes;
      const vehicleReservations = resByVehicle.get(vehicle.id) ?? [];

      // Read-path symmetric expansion: expand the existing reservation by buffer on both sides.
      // See journal.md Decision 1 Addendum 2.
      return !vehicleReservations.some((r: Reservation) =>
        overlaps(
          slotStart,
          slotEnd,
          addMinutes(r.startTime, -roundedBuffer),
          addMinutes(r.endTime, roundedBuffer)
        )
      );
    });

    slots.push({ time: slotTimeStr, available });
  }

  logger.info({
    event: 'availability.check',
    vehicleType: params.vehicleType,
    location: params.location,
    date: dateOnly,
    durationMins: params.durationMins,
    vehicleCount: vehicles.length,
    totalSlots: slots.length,
    availableSlots: slots.filter(s => s.available).length,
    durationMs: Date.now() - checkStart,
  }, 'availability check complete');

  return { date: dateOnly, slots };
}
