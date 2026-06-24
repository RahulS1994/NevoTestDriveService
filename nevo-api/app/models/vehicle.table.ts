export interface VehiclesTable {
  id: string;
  type: string;
  location: string;
  available_from_time: string;
  available_to_time: string;
  available_days: string[];
  minimum_minutes_between_bookings: number;
}
