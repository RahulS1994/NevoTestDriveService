import type { SlotInfo, Reservation } from './types.js';

export class ApiResponseError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiResponseError';
  }
}

interface ApiErrorBody {
  error: { code: string; message: string; requestId: string };
}

export interface AvailabilityResponse {
  date: string;
  slots: SlotInfo[];
}

export async function fetchAvailability(
  baseUrl: string,
  params: { location: string; vehicleType: string; startDateTime: string; durationMins: number },
): Promise<AvailabilityResponse> {
  const qs = new URLSearchParams({
    location: params.location,
    vehicleType: params.vehicleType,
    startDateTime: params.startDateTime,
    durationMins: String(params.durationMins),
  });
  const res = await fetch(`${baseUrl}/api/availability?${qs}`);
  if (!res.ok) {
    const body: ApiErrorBody = await res.json();
    throw new ApiResponseError(res.status, body.error.code, body.error.message);
  }
  return res.json();
}

export async function createReservation(
  baseUrl: string,
  params: {
    vehicleType: string;
    location: string;
    startDateTime: string;
    durationMins: number;
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    idempotencyKey: string;
  },
): Promise<{ reservation: Reservation }> {
  const res = await fetch(`${baseUrl}/api/reservations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const body: ApiErrorBody = await res.json();
    throw new ApiResponseError(res.status, body.error.code, body.error.message);
  }
  return res.json();
}
