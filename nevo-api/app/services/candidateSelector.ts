import { addMinutes } from 'date-fns';
import { getDayKey } from './days.js';
import { rankVehicles, type RankingContext } from './distributionRanker.js';
import type { ReservationRepository } from '../repositories/ReservationRepository.js';
import type { Vehicle } from '../models/index.js';
import type { Logger } from '../utils/logger.js';

export interface SelectCandidatesParams {
  vehicleType: string;
  location: string;
  startTime: Date;
  durationMins: number;
  slotGranularityMinutes: number;
}

function formatTimeStr(date: Date): string {
  return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`;
}

export async function selectCandidates(
  params: SelectCandidatesParams,
  repository: ReservationRepository,
  logger: Logger,
): Promise<Vehicle[]> {
  const selectionStart = Date.now();
  const endTime = addMinutes(params.startTime, params.durationMins);

  const context: RankingContext = {
    windowStart:            params.startTime,
    windowDays:             14,
    slotGranularityMinutes: params.slotGranularityMinutes,
  };

  const vehiclesWithLoad = await repository.findCandidateVehicles({
    vehicleType:  params.vehicleType,
    location:     params.location,
    dayKey:       getDayKey(params.startTime),
    startTimeStr: formatTimeStr(params.startTime),
    endTimeStr:   formatTimeStr(endTime),
    windowDays:   context.windowDays,
  });

  const ranked = rankVehicles(vehiclesWithLoad, context);

  logger.info({
    event: 'candidate.selection',
    vehicleType: params.vehicleType,
    location: params.location,
    candidateCount: vehiclesWithLoad.length,
    rankedCount: ranked.length,
    topCandidateId: ranked[0]?.id ?? null,
    durationMs: Date.now() - selectionStart,
  }, 'candidates ranked by utilisation');

  return ranked;
}
