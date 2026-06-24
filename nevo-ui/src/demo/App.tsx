import { TestDriveWidget } from '../TestDriveWidget/index.js';
import styles from './App.module.css';

const WIDGETS = [
  { vehicleType: 'tesla_model3', location: 'dublin', label: 'Model 3' },
  { vehicleType: 'tesla_modelx', location: 'dublin', label: 'Model X' },
  { vehicleType: 'tesla_modely', location: 'dublin', label: 'Model Y' },
  { vehicleType: 'tesla_model3', location: 'dublin', label: 'Model 3' },
  { vehicleType: 'tesla_modelx', location: 'dublin', label: 'Model X' },
] as const;

export function App() {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>Nevo Test Drive</h1>
        <p>Book a test drive at a time that works for you.</p>
      </header>
      <div className={styles.widgetRow}>
        {WIDGETS.map(({ vehicleType, location, label }) => (
          <div key={vehicleType} className={styles.widgetWrapper}>
            <h2 className={styles.modelLabel}>{label}</h2>
            <TestDriveWidget
              vehicleType={vehicleType}
              location={location}
              durationMins={45}
              onBookingComplete={(r) => console.log('Booking confirmed:', r.id)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
