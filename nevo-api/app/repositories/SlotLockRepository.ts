import { Kysely, sql } from 'kysely';
import type { Database, Vehicle, Reservation } from '../models/index.js';
import type {
  ReservationRepository,
  BookSlotParams,
  BookingResult,
  CandidateQueryParams,
  VehicleWithLoad,
  VehiclesForDayParams,
} from './ReservationRepository.js';
import { computeSlotKeys } from '../services/slotComputation.js';
import type { Logger } from '../utils/logger.js';

function isPgError(err: unknown): err is { code: string; constraint?: string } {
  return err instanceof Error && 'code' in err;
}

function jitter(minMs: number, maxMs: number): number {
  return Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
}

function mapToVehicle(row: {
  id: string;
  type: string;
  location: string;
  available_from_time: string;
  available_to_time: string;
  available_days: string[];
  minimum_minutes_between_bookings: number;
}): Vehicle {
  return {
    id: row.id,
    type: row.type,
    location: row.location,
    availableFromTime: row.available_from_time,
    availableToTime: row.available_to_time,
    availableDays: row.available_days,
    minimumMinutesBetweenBookings: row.minimum_minutes_between_bookings,
  };
}

function mapToReservation(row: {
  id: string;
  vehicle_id: string;
  start_time: Date;
  end_time: Date;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  idempotency_key: string;
  created_at: Date;
}): Reservation {
  return {
    id: row.id,
    vehicleId: row.vehicle_id,
    startTime: row.start_time,
    endTime: row.end_time,
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    customerPhone: row.customer_phone,
    idempotencyKey: row.idempotency_key,
    createdAt: row.created_at,
  };
}

export class SlotLockRepository implements ReservationRepository {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly slotGranularityMinutes: number
  ) {}

  async findCandidateVehicles(params: CandidateQueryParams): Promise<VehicleWithLoad[]> {
    const rows = await this.db
      .selectFrom('vehicles as v')
      .leftJoin('reservations as r', (join) =>
        join
          .onRef('r.vehicle_id', '=', 'v.id')
          .on(sql<boolean>`
            r.start_time >= now()
            AND r.start_time < now() + ${sql.lit(params.windowDays)} * interval '1 day'
          `)
      )
      .select([
        'v.id',
        'v.type',
        'v.location',
        'v.available_from_time',
        'v.available_to_time',
        'v.available_days',
        'v.minimum_minutes_between_bookings',
        sql<number>`COALESCE(SUM(EXTRACT(EPOCH FROM (r.end_time - r.start_time)) / 60), 0)`.as('booked_minutes'),
        sql<number>`COUNT(r.id)`.as('booking_count'),
      ])
      .where('v.type', '=', params.vehicleType)
      .where('v.location', '=', params.location)
      .where(sql<boolean>`${params.dayKey} = ANY(v.available_days)`)
      .where(sql<boolean>`${params.startTimeStr}::time >= v.available_from_time`)
      .where(sql<boolean>`${params.endTimeStr}::time <= v.available_to_time`)
      .groupBy('v.id')
      .execute();

    return rows.map((row) => ({
      ...mapToVehicle(row),
      bookedMinutes: Number(row.booked_minutes),
      bookingCount:  Number(row.booking_count),
    }));
  }

  async bookSlot(params: BookSlotParams, logger?: Logger): Promise<BookingResult> {
    // Idempotency early-exit: if we've seen this key before, return the existing result.
    // This happens before any slot-lock attempt so a duplicate never writes new rows.
    const existing = await this.db
      .selectFrom('reservations')
      .selectAll()
      .where('idempotency_key', '=', params.idempotencyKey)
      .executeTakeFirst();

    if (existing) {
      logger?.info({
        event: 'slot_lock.idempotent_return',
        vehicleId: params.vehicleId,
        reservationId: existing.id,
      }, 'duplicate submission — returning existing');
      return { status: 'CONFIRMED', reservation: mapToReservation(existing) };
    }

    // Pre-buffer only: [startTime - roundedBuffer, endTime). See journal.md Decision 1 Addendum 2.
    const slots = computeSlotKeys(
      params.startTime,
      params.endTime,
      params.minimumMinutesBetweenBookings,
      this.slotGranularityMinutes
    );

    logger?.debug({
      event: 'slot_lock.attempt',
      vehicleId: params.vehicleId,
      slotCount: slots.length,
      startTime: params.startTime.toISOString(),
    }, 'attempting slot lock transaction');

    let confirmed: Reservation | undefined;

    try {
      await this.db.transaction().execute(async (trx) => {
        const row = await trx
          .insertInto('reservations')
          .values({
            vehicle_id: params.vehicleId,
            start_time: params.startTime,
            end_time: params.endTime,
            customer_name: params.customerName,
            customer_email: params.customerEmail,
            customer_phone: params.customerPhone,
            idempotency_key: params.idempotencyKey,
            // id and created_at have DB defaults; Kysely's Generated<T> omits them from inserts
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        await trx
          .insertInto('slot_locks')
          .values(slots.map((slot) => ({ vehicle_id: params.vehicleId, slot_start: slot })))
          .execute();

        confirmed = mapToReservation(row);
      });
    } catch (err) {
      if (isPgError(err)) {
        if (err.code === '23505') {
          // Distinguish a duplicate submission (idempotency key) from a genuine slot conflict.
          // PostgreSQL auto-names an inline UNIQUE column constraint as {table}_{column}_key.
          if (err.constraint === 'reservations_idempotency_key_key') {
            const dup = await this.db
              .selectFrom('reservations')
              .selectAll()
              .where('idempotency_key', '=', params.idempotencyKey)
              .executeTakeFirstOrThrow();
            return { status: 'CONFIRMED', reservation: mapToReservation(dup) };
          }
          logger?.debug({
            event: 'slot_lock.conflict',
            vehicleId: params.vehicleId,
            constraint: err.constraint,
          }, 'slot lock unique constraint hit');
          return { status: 'CONFLICT' };
        }
        if (err.code === '40P01') {
          // Deadlock — the slot may still be free; caller retries this same candidate.
          // See journal.md Decision 1 addendum for why this is distinct from a real conflict.
          logger?.warn({
            event: 'slot_lock.deadlock',
            vehicleId: params.vehicleId,
          }, 'deadlock detected in slot lock transaction');
          return { status: 'RETRY_SAME', backoffMs: jitter(10, 50) };
        }
      }
      throw err;
    }

    return { status: 'CONFIRMED', reservation: confirmed! };
  }

  async findVehiclesForDay(params: VehiclesForDayParams): Promise<Vehicle[]> {
    const rows = await this.db
      .selectFrom('vehicles')
      .select([
        'id',
        'type',
        'location',
        'available_from_time',
        'available_to_time',
        'available_days',
        'minimum_minutes_between_bookings',
      ])
      .where('type', '=', params.vehicleType)
      .where('location', '=', params.location)
      .where(sql<boolean>`${params.dayKey} = ANY(available_days)`)
      .execute();

    return rows.map(mapToVehicle);
  }

  async findReservationsForDay(vehicleIds: string[], dateOnly: string): Promise<Reservation[]> {
    if (vehicleIds.length === 0) return [];

    const dayStart = new Date(`${dateOnly}T00:00:00Z`);
    const dayEnd = new Date(dayStart);
    dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

    const rows = await this.db
      .selectFrom('reservations')
      .selectAll()
      .where('vehicle_id', 'in', vehicleIds)
      .where('start_time', '>=', dayStart)
      .where('start_time', '<', dayEnd)
      .execute();

    return rows.map(mapToReservation);
  }
}
