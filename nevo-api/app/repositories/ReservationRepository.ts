// To add a new backend: implement this interface, add a Literal to ConfigSchema's union in
// app/utils/schema.ts, add one case to repositoryFactory.ts. Nothing else changes.
// See journal.md Decision 1.

import type { Vehicle, Reservation } from '../models/index.js';
import type { Logger } from '../utils/logger.js';

export interface VehicleWithLoad extends Vehicle {
  bookedMinutes: number;
  bookingCount:  number;
}

export type BookingResult =
  | { status: 'CONFIRMED'; reservation: Reservation }
  | { status: 'CONFLICT' }
  | { status: 'RETRY_SAME'; backoffMs: number };

export interface BookSlotParams {
  vehicleId: string;
  startTime: Date;
  endTime: Date;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  idempotencyKey: string;
  minimumMinutesBetweenBookings: number;
}

export interface CandidateQueryParams {
  vehicleType: string;
  location: string;
  dayKey: string;       // 'mon', 'thu', etc. — caller computes via getDayKey()
  startTimeStr: string; // 'HH:MM' UTC — compared against available_from_time
  endTimeStr: string;   // 'HH:MM' UTC — compared against available_to_time
  windowDays: number;
}

export interface VehiclesForDayParams {
  vehicleType: string;
  location: string;
  dayKey: string;
}

export interface ReservationRepository {
  bookSlot(params: BookSlotParams, logger?: Logger): Promise<BookingResult>;
  findCandidateVehicles(params: CandidateQueryParams): Promise<VehicleWithLoad[]>;
  findVehiclesForDay(params: VehiclesForDayParams): Promise<Vehicle[]>;
  findReservationsForDay(vehicleIds: string[], dateOnly: string): Promise<Reservation[]>;
}
