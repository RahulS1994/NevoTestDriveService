export interface Reservation {
  id: string;
  vehicleId: string;
  startTime: Date;
  endTime: Date;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  idempotencyKey: string;
  createdAt: Date;
}
