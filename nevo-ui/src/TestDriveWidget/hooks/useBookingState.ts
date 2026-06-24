import { useReducer, useEffect, useRef } from 'react';
import type { BookingState, BookingAction, Reservation, SlotInfo } from '../types.js';
import { fetchAvailability, createReservation, ApiResponseError } from '../api.js';

const ERROR_MESSAGES = {
  network: 'Connection error. Please check your connection and try again.',
  NO_AVAILABILITY: 'No slots available for this date. Please try another date.',
  SLOT_TAKEN: 'This slot was just taken. Please choose another time.',
  INTERNAL_ERROR: 'Something went wrong on our end. Please try again in a moment.',
} as const;

function bookingReducer(state: BookingState, action: BookingAction): BookingState {
  switch (action.type) {
    case 'SELECT_DATE':
      return { phase: 'FETCHING_AVAILABILITY', selectedDate: action.date };

    case 'AVAILABILITY_LOADED':
      if (state.phase === 'FETCHING_AVAILABILITY') {
        return { phase: 'SELECTING_SLOT', selectedDate: state.selectedDate, slots: action.slots };
      }
      return state;

    case 'AVAILABILITY_LOAD_FAILED':
      if (state.phase === 'FETCHING_AVAILABILITY') {
        return {
          phase: 'ERROR',
          errorType: action.errorType,
          message: action.message,
          selectedDate: state.selectedDate,
        };
      }
      return state;

    case 'SELECT_SLOT':
      if (state.phase === 'SELECTING_SLOT' || state.phase === 'SLOT_TAKEN') {
        return {
          phase: 'ENTERING_DETAILS',
          selectedDate: state.selectedDate,
          selectedTime: action.time,
          slots: state.slots,
        };
      }
      return state;

    case 'SUBMIT_DETAILS':
      if (state.phase === 'ENTERING_DETAILS') {
        return {
          phase: 'CONFIRMING',
          selectedDate: state.selectedDate,
          selectedTime: state.selectedTime,
          slots: state.slots,
          // Generated exactly once per booking attempt — see journal.md Decision 9
          idempotencyKey: crypto.randomUUID(),
          customerDetails: action.customerDetails,
        };
      }
      return state;

    case 'BOOKING_SUCCESS':
      return { phase: 'SUCCESS', reservation: action.reservation };

    case 'BOOKING_CONFLICT':
    case 'BOOKING_NO_AVAILABILITY':
    case 'BOOKING_NETWORK_ERROR': {
      const selectedDate = state.phase === 'CONFIRMING' ? state.selectedDate : '';
      return { phase: 'SLOT_TAKEN', selectedDate, slots: action.slots };
    }

    case 'BOOKING_ERROR': {
      const selectedDate = state.phase === 'CONFIRMING' ? state.selectedDate : undefined;
      return {
        phase: 'ERROR',
        errorType: 'INTERNAL_ERROR',
        message: action.message,
        selectedDate,
      };
    }

    case 'BOOK_ANOTHER':
      if (state.phase === 'SUCCESS') {
        return {
          phase: 'FETCHING_AVAILABILITY',
          selectedDate: state.reservation.startTime.slice(0, 10),
        };
      }
      return state;

    case 'BACK_TO_DATES':
      return { phase: 'SELECTING_DATE' };

    default:
      return state;
  }
}

interface UseBookingStateProps {
  vehicleType: string;
  location: string;
  durationMins: number;
  apiBaseUrl: string;
  onBookingComplete?: (reservation: Reservation) => void;
}

export function useBookingState({
  vehicleType,
  location,
  durationMins,
  apiBaseUrl,
  onBookingComplete,
}: UseBookingStateProps): { state: BookingState; dispatch: React.Dispatch<BookingAction> } {
  const [state, dispatch] = useReducer(bookingReducer, { phase: 'SELECTING_DATE' });

  // Always-fresh props ref — lets effects read current prop values without stale closure risk
  // and without registering props as effect dependencies.
  const propsRef = useRef({ vehicleType, location, durationMins, apiBaseUrl });
  useEffect(() => {
    propsRef.current = { vehicleType, location, durationMins, apiBaseUrl };
  });

  const onBookingCompleteRef = useRef(onBookingComplete);
  useEffect(() => {
    onBookingCompleteRef.current = onBookingComplete;
  });

  // Fetch availability whenever phase enters FETCHING_AVAILABILITY
  const fetchingDate = state.phase === 'FETCHING_AVAILABILITY' ? state.selectedDate : null;
  useEffect(() => {
    if (state.phase !== 'FETCHING_AVAILABILITY') return;
    let cancelled = false;
    const date = state.selectedDate;
    const { apiBaseUrl: url, location: loc, vehicleType: vt, durationMins: dur } = propsRef.current;

    Promise.all([
      fetchAvailability(url, {
        location: loc,
        vehicleType: vt,
        startDateTime: `${date}T00:00:00Z`,
        durationMins: dur,
      }),
      new Promise<void>((resolve) => setTimeout(resolve, 300)),
    ])
      .then(([result]) => {
        if (!cancelled) dispatch({ type: 'AVAILABILITY_LOADED', slots: result.slots });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiResponseError) {
          dispatch({
            type: 'AVAILABILITY_LOAD_FAILED',
            errorType: 'INTERNAL_ERROR',
            message: ERROR_MESSAGES.INTERNAL_ERROR,
          });
        } else {
          dispatch({
            type: 'AVAILABILITY_LOAD_FAILED',
            errorType: 'network',
            message: ERROR_MESSAGES.network,
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [state.phase, fetchingDate]);

  // Submit reservation whenever phase enters CONFIRMING
  const confirmingKey = state.phase === 'CONFIRMING' ? state.idempotencyKey : null;
  useEffect(() => {
    if (state.phase !== 'CONFIRMING') return;
    let cancelled = false;
    const { selectedDate, selectedTime, idempotencyKey, customerDetails } = state;
    const { apiBaseUrl: url, location: loc, vehicleType: vt, durationMins: dur } = propsRef.current;

    const doRefetch = async (): Promise<SlotInfo[]> => {
      try {
        const fresh = await fetchAvailability(url, {
          location: loc,
          vehicleType: vt,
          startDateTime: `${selectedDate}T00:00:00Z`,
          durationMins: dur,
        });
        return fresh.slots;
      } catch {
        return [];
      }
    };

    createReservation(url, {
      vehicleType: vt,
      location: loc,
      startDateTime: `${selectedDate}T${selectedTime}:00Z`,
      durationMins: dur,
      ...customerDetails,
      idempotencyKey,
    })
      .then((result) => {
        if (!cancelled) dispatch({ type: 'BOOKING_SUCCESS', reservation: result.reservation });
      })
      .catch(async (err: unknown) => {
        if (cancelled) return;

        if (err instanceof ApiResponseError) {
          if (err.status === 409) {
            const slots = await doRefetch();
            if (!cancelled) dispatch({ type: 'BOOKING_CONFLICT', slots });
          } else if (err.status === 422) {
            const slots = await doRefetch();
            if (!cancelled) dispatch({ type: 'BOOKING_NO_AVAILABILITY', slots });
          } else {
            // 400 or 500 — availability unchanged, no re-fetch
            if (!cancelled)
              dispatch({ type: 'BOOKING_ERROR', message: ERROR_MESSAGES.INTERNAL_ERROR });
          }
        } else {
          // Network error — re-fetch so user sees current state
          const slots = await doRefetch();
          if (!cancelled) dispatch({ type: 'BOOKING_NETWORK_ERROR', slots });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [state.phase, confirmingKey]);

  // Fire onBookingComplete once on SUCCESS
  // [state] covers both state.phase and state.reservation; ref keeps callback fresh
  useEffect(() => {
    if (state.phase === 'SUCCESS') {
      onBookingCompleteRef.current?.(state.reservation);
    }
  }, [state]);

  return { state, dispatch };
}
