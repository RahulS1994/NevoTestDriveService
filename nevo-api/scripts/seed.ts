import 'dotenv/config';
import pg from 'pg';
import fs from 'fs';

interface VehicleJson {
  id: string;
  type: string;
  location: string;
  availableFromTime: string;
  availableToTime: string;
  availableDays: string[];
  minimumMinutesBetweenBookings: number;
}

async function seed(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('DATABASE_URL is required');
    process.exit(1);
  }

  const vehiclesPath = '/app/data/vehicles.json';

  if (!fs.existsSync(vehiclesPath)) {
    console.error(`vehicles.json not found at ${vehiclesPath}`);
    process.exit(1);
  }

  const { vehicles }: { vehicles: VehicleJson[] } = JSON.parse(
    fs.readFileSync(vehiclesPath, 'utf-8')
  );

  const client = new pg.Client({ connectionString });
  await client.connect();

  try {
    for (const v of vehicles) {
      await client.query(
        `INSERT INTO vehicles (id, type, location, available_from_time, available_to_time, available_days, minimum_minutes_between_bookings)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [
          v.id,
          v.type,
          v.location,
          v.availableFromTime,
          v.availableToTime,
          v.availableDays,
          v.minimumMinutesBetweenBookings,
        ]
      );
    }
    console.log(`seeded ${vehicles.length} vehicles`);
  } finally {
    await client.end();
  }
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
