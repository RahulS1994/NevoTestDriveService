import type { Generated } from 'kysely';

export interface ReservationsTable {
  id: Generated<string>;
  vehicle_id: string;
  start_time: Date;
  end_time: Date;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  idempotency_key: string;
  created_at: Generated<Date>;
}
