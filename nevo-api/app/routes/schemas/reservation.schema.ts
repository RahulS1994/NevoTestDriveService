import { Type } from '@sinclair/typebox';

const UTC_DATETIME_PATTERN = '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(Z|\\+00:00)$';

export const ReservationRequestSchema = Type.Object({
  vehicleType: Type.String({ description: 'Vehicle model identifier, e.g. "tesla_model3"' }),
  location: Type.String({ description: 'Location identifier, e.g. "dublin" or "cork"' }),
  startDateTime: Type.String({
    pattern: UTC_DATETIME_PATTERN,
    description: 'UTC datetime. Z or +00:00 suffix required.',
  }),
  durationMins: Type.Integer({ minimum: 1, maximum: 120, description: 'Test drive duration in minutes (must be a multiple of slot granularity)' }),
  customerName: Type.String({ description: 'Full name of the customer' }),
  customerEmail: Type.String({ description: 'Customer email address' }),
  customerPhone: Type.String({
    pattern: '^\\+[1-9]\\d{7,14}$',
    description: 'Customer phone number in E.164 format (e.g. +353851234567)',
  }),
  idempotencyKey: Type.String({ description: 'Client-generated UUID. Re-submitting with the same key returns the original booking.' }),
});

export const ReservationResponseSchema = Type.Object({
  reservation: Type.Object({
    id: Type.String({ description: 'Reservation UUID' }),
    vehicleId: Type.String({ description: 'ID of the assigned vehicle' }),
    startTime: Type.String({ description: 'Booking start time in UTC with Z suffix' }),
    endTime: Type.String({ description: 'Booking end time in UTC with Z suffix' }),
    customerName: Type.String(),
    customerEmail: Type.String(),
    customerPhone: Type.String(),
    idempotencyKey: Type.String(),
    createdAt: Type.String({ description: 'Timestamp when the reservation was created, UTC with Z suffix' }),
  }),
});
