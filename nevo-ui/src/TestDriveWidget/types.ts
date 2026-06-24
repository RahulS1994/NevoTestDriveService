export interface SlotInfo {
  time: string;
  available: boolean;
}

export interface CustomerDetails {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
}

export interface Reservation {
  id: string;
  vehicleId: string;
  startTime: string;
  endTime: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  idempotencyKey: string;
  createdAt: string;
}

export type BookingState =
  | { phase: 'SELECTING_DATE' }
  | { phase: 'FETCHING_AVAILABILITY'; selectedDate: string }
  | { phase: 'SELECTING_SLOT'; selectedDate: string; slots: SlotInfo[] }
  | { phase: 'ENTERING_DETAILS'; selectedDate: string; selectedTime: string; slots: SlotInfo[] }
  | { phase: 'CONFIRMING'; selectedDate: string; selectedTime: string; slots: SlotInfo[]; idempotencyKey: string; customerDetails: CustomerDetails }
  | { phase: 'SUCCESS'; reservation: Reservation }
  | { phase: 'SLOT_TAKEN'; selectedDate: string; slots: SlotInfo[] }
  | { phase: 'ERROR'; errorType: 'network' | 'NO_AVAILABILITY' | 'INTERNAL_ERROR'; message: string; selectedDate?: string };

export type BookingAction =
  | { type: 'SELECT_DATE'; date: string }
  | { type: 'AVAILABILITY_LOADED'; slots: SlotInfo[] }
  | { type: 'AVAILABILITY_LOAD_FAILED'; errorType: 'network' | 'NO_AVAILABILITY' | 'INTERNAL_ERROR'; message: string }
  | { type: 'SELECT_SLOT'; time: string }
  | { type: 'SUBMIT_DETAILS'; customerDetails: CustomerDetails }
  | { type: 'BOOKING_SUCCESS'; reservation: Reservation }
  | { type: 'BOOKING_CONFLICT'; slots: SlotInfo[] }
  | { type: 'BOOKING_NO_AVAILABILITY'; slots: SlotInfo[] }
  | { type: 'BOOKING_NETWORK_ERROR'; slots: SlotInfo[] }
  | { type: 'BOOKING_ERROR'; message: string }
  | { type: 'BOOK_ANOTHER' }
  | { type: 'BACK_TO_DATES' };

export interface TestDriveWidgetProps {
  vehicleType: string;
  location: string;
  durationMins?: number;
  apiBaseUrl?: string;
  theme?: { accentColor?: string; fontFamily?: string };
  onBookingComplete?: (reservation: Reservation) => void;
}
