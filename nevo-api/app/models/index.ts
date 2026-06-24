import type { VehiclesTable } from './vehicle.table.js';
import type { ReservationsTable } from './reservation.table.js';
import type { SlotLocksTable } from './slotLock.table.js';
import type { DeploymentMetadataTable } from './deploymentMetadata.table.js';

export interface Database {
  vehicles: VehiclesTable;
  reservations: ReservationsTable;
  slot_locks: SlotLocksTable;
  deployment_metadata: DeploymentMetadataTable;
}

export type { VehiclesTable } from './vehicle.table.js';
export type { ReservationsTable } from './reservation.table.js';
export type { SlotLocksTable } from './slotLock.table.js';
export type { DeploymentMetadataTable } from './deploymentMetadata.table.js';
export type { Vehicle } from './vehicle.js';
export type { Reservation } from './reservation.js';
