import { Type } from '@sinclair/typebox';

const UTC_DATETIME_PATTERN = '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(Z|\\+00:00)$';

export const AvailabilityRequestSchema = Type.Object({
  location: Type.String({ description: 'Location identifier, e.g. "dublin" or "cork"' }),
  vehicleType: Type.String({ description: 'Vehicle model identifier, e.g. "tesla_model3"' }),
  startDateTime: Type.String({
    pattern: UTC_DATETIME_PATTERN,
    description: 'UTC datetime. Z or +00:00 suffix required.',
  }),
  durationMins: Type.Integer({ minimum: 1, maximum: 120, description: 'Test drive duration in minutes (must be a multiple of slot granularity)' }),
});

export const AvailabilityResponseSchema = Type.Object({
  date: Type.String({ description: 'Date of the availability grid in YYYY-MM-DD format' }),
  slots: Type.Array(
    Type.Object({
      time: Type.String({ description: 'UTC datetime of slot start with Z suffix' }),
      available: Type.Boolean({ description: 'Whether at least one matching vehicle is free for this slot' }),
    })
  ),
});
