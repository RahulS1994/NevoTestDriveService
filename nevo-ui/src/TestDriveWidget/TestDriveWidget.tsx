import type { TestDriveWidgetProps } from './types.js';
import { useBookingState } from './hooks/useBookingState.js';
import { DateStrip } from './components/DateStrip/index.js';
import { SlotGrid } from './components/SlotGrid/index.js';
import { DetailsForm } from './components/DetailsForm/index.js';
import styles from './TestDriveWidget.module.css';

export function TestDriveWidget({
  vehicleType,
  location,
  durationMins = 45,
  apiBaseUrl = '',
  theme,
  onBookingComplete,
}: TestDriveWidgetProps) {
  const { state, dispatch } = useBookingState({
    vehicleType,
    location,
    durationMins,
    apiBaseUrl,
    onBookingComplete,
  });

  const accentColor = theme?.accentColor;
  const cssVars = {
    '--accent': accentColor ?? '#0070f3',
    '--font': theme?.fontFamily ?? 'inherit',
  } as React.CSSProperties;

  const selectedDate =
    state.phase !== 'SELECTING_DATE' && state.phase !== 'SUCCESS' && state.phase !== 'ERROR'
      ? state.selectedDate
      : state.phase === 'ERROR'
        ? state.selectedDate ?? null
        : null;

  const showDateStrip =
    state.phase === 'SELECTING_DATE' ||
    state.phase === 'FETCHING_AVAILABILITY' ||
    state.phase === 'SELECTING_SLOT' ||
    state.phase === 'SLOT_TAKEN' ||
    (state.phase === 'ERROR' && !!state.selectedDate);

  const showSlotArea =
    state.phase === 'SELECTING_DATE' ||
    state.phase === 'FETCHING_AVAILABILITY' ||
    state.phase === 'SELECTING_SLOT' ||
    state.phase === 'SLOT_TAKEN';

  return (
    <div className={styles.widget} style={cssVars}>
      <p className={styles.location}>📍 {location}</p>

      {showDateStrip && (
        <DateStrip
          selectedDate={selectedDate}
          onSelectDate={(date) => dispatch({ type: 'SELECT_DATE', date })}
          accentColor={accentColor}
        />
      )}

      {showSlotArea && <div className={styles.slotArea}>
        {state.phase === 'SELECTING_DATE' && (
          <p className={styles.hint}>Select a date to see available times.</p>
        )}

        {(state.phase === 'FETCHING_AVAILABILITY' || state.phase === 'SELECTING_SLOT' || state.phase === 'SLOT_TAKEN') && (
          <p className={styles.durationHint}>Duration: {durationMins} minutes</p>
        )}

        {state.phase === 'FETCHING_AVAILABILITY' && (
          <SlotGrid
            slots={[]}
            selectedTime={null}
            isLoading
            onSelectSlot={() => {}}
            accentColor={accentColor}
          />
        )}

        {(state.phase === 'SELECTING_SLOT' || state.phase === 'SLOT_TAKEN') && (
          <>
            {state.phase === 'SLOT_TAKEN' && (
              <p className={styles.slotTakenBanner}>
                That slot was just taken — please choose another time.
              </p>
            )}
            <SlotGrid
              slots={state.slots}
              selectedTime={null}
              isLoading={false}
              onSelectSlot={(time) => dispatch({ type: 'SELECT_SLOT', time })}
              accentColor={accentColor}
            />
          </>
        )}
      </div>}

      {(state.phase === 'ENTERING_DETAILS' || state.phase === 'CONFIRMING') && (
        <DetailsForm
          selectedDate={state.selectedDate}
          selectedTime={state.selectedTime}
          durationMins={durationMins}
          onSubmit={(details) => dispatch({ type: 'SUBMIT_DETAILS', customerDetails: details })}
          onBack={() => dispatch({ type: 'BACK_TO_DATES' })}
          isSubmitting={state.phase === 'CONFIRMING'}
          accentColor={accentColor}
        />
      )}

      {state.phase === 'SUCCESS' && (
        <div className={styles.successCard}>
          <div className={styles.successIcon} aria-hidden="true">✓</div>
          <h2>Booking confirmed!</h2>
          <div className={styles.reservationDetails}>
            <div>
              <span className={styles.detailLabel}>Date & time</span>
              <span className={styles.detailValue}>
                {new Date(state.reservation.startTime).toLocaleString('en-GB', {
                  weekday: 'short',
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                  timeZone: 'UTC',
                })} UTC
              </span>
            </div>
            <div>
              <span className={styles.detailLabel}>Name</span>
              <span className={styles.detailValue}>{state.reservation.customerName}</span>
            </div>
            <div className={styles.confirmationRow}>
              <span className={styles.detailLabel}>Confirmation</span>
              <span className={styles.confirmationId}>{state.reservation.id}</span>
            </div>
          </div>
          <button
            className={styles.bookAnotherBtn}
            style={{ backgroundColor: accentColor ?? 'var(--accent, #0070f3)', borderColor: accentColor ?? 'var(--accent, #0070f3)' }}
            onClick={() => dispatch({ type: 'BOOK_ANOTHER' })}
          >
            Book another
          </button>
        </div>
      )}

      {state.phase === 'ERROR' && (
        <div className={styles.errorCard}>
          <p className={styles.errorMessage}>{state.message}</p>
          <button
            className={styles.backBtn}
            onClick={() => dispatch({ type: 'BACK_TO_DATES' })}
          >
            Back to dates
          </button>
        </div>
      )}
    </div>
  );
}
