export interface TrailPoint {
  lat: number;
  lng: number;
  recordedAt: string;
  speedMps?: number | null;
  batteryPct?: number | null;
  accuracyM?: number | null;
}

export interface DetectedStop {
  lat: number;
  lng: number;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  pointCount: number;
}

export interface TripSummary {
  ordered: TrailPoint[];
  totalDistanceKm: number;
  durationSec: number;
  movingSec: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  stops: DetectedStop[];
  pointCount: number;
}

const EARTH_RADIUS_M = 6_371_000;
const STOP_RADIUS_M = 45;
const MIN_STOP_DURATION_SEC = 120;
const MAX_REASONABLE_SPEED_MPS = 120; // ~432 km/h filter against GPS jitter spikes

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function sortTrailChronologically(points: TrailPoint[]): TrailPoint[] {
  return [...points].sort(
    (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime(),
  );
}

export function analyzeDeviceTrail(points: TrailPoint[]): TripSummary {
  const ordered = sortTrailChronologically(points);
  if (ordered.length === 0) {
    return {
      ordered,
      totalDistanceKm: 0,
      durationSec: 0,
      movingSec: 0,
      avgSpeedKmh: 0,
      maxSpeedKmh: 0,
      stops: [],
      pointCount: 0,
    };
  }

  let totalMeters = 0;
  let movingSec = 0;
  let maxSpeedMps = 0;

  for (const pt of ordered) {
    if (typeof pt.speedMps === 'number' && Number.isFinite(pt.speedMps) && pt.speedMps >= 0 && pt.speedMps <= MAX_REASONABLE_SPEED_MPS) {
      if (pt.speedMps > maxSpeedMps) maxSpeedMps = pt.speedMps;
    }
  }

  for (let i = 1; i < ordered.length; i += 1) {
    const prev = ordered[i - 1];
    const curr = ordered[i];
    const distM = haversineMeters(prev, curr);
    const dtSec = Math.max(0, (new Date(curr.recordedAt).getTime() - new Date(prev.recordedAt).getTime()) / 1000);
    if (dtSec > 0) {
      const segSpeedMps = distM / dtSec;
      if (segSpeedMps <= MAX_REASONABLE_SPEED_MPS) {
        totalMeters += distM;
        if (segSpeedMps >= 0.5) {
          movingSec += dtSec;
        }
        if (curr.speedMps == null && segSpeedMps > maxSpeedMps) {
          maxSpeedMps = segSpeedMps;
        }
      }
    } else if (distM <= 500) {
      totalMeters += distM;
    }
  }

  // Detect stationary stops using an anchor cluster radius
  const stops: DetectedStop[] = [];
  let clusterStart = 0;
  while (clusterStart < ordered.length) {
    const anchor = ordered[clusterStart];
    let sumLat = anchor.lat;
    let sumLng = anchor.lng;
    let count = 1;
    let clusterEnd = clusterStart;

    for (let j = clusterStart + 1; j < ordered.length; j += 1) {
      const candidate = ordered[j];
      if (haversineMeters(anchor, candidate) <= STOP_RADIUS_M) {
        sumLat += candidate.lat;
        sumLng += candidate.lng;
        count += 1;
        clusterEnd = j;
      } else {
        break;
      }
    }

    const startMs = new Date(ordered[clusterStart].recordedAt).getTime();
    const endMs = new Date(ordered[clusterEnd].recordedAt).getTime();
    const durationSec = Math.max(0, Math.round((endMs - startMs) / 1000));
    if (count >= 2 && durationSec >= MIN_STOP_DURATION_SEC) {
      stops.push({
        lat: sumLat / count,
        lng: sumLng / count,
        startedAt: ordered[clusterStart].recordedAt,
        endedAt: ordered[clusterEnd].recordedAt,
        durationSec,
        pointCount: count,
      });
    }
    clusterStart = clusterEnd + 1;
  }

  const firstMs = new Date(ordered[0].recordedAt).getTime();
  const lastMs = new Date(ordered[ordered.length - 1].recordedAt).getTime();
  const durationSec = Math.max(0, Math.round((lastMs - firstMs) / 1000));
  const totalDistanceKm = totalMeters / 1000;
  const speedBaseSec = movingSec >= 30 ? movingSec : durationSec;
  const avgSpeedKmh = speedBaseSec > 0 ? totalDistanceKm / (speedBaseSec / 3600) : 0;

  return {
    ordered,
    totalDistanceKm,
    durationSec,
    movingSec: Math.round(movingSec),
    avgSpeedKmh,
    maxSpeedKmh: maxSpeedMps * 3.6,
    stops,
    pointCount: ordered.length,
  };
}

export function formatDistanceKm(km: number): string {
  if (km < 1) return `${Math.round(km * 1000)} m`;
  if (km < 100) return `${km.toFixed(2)} km`;
  return `${km.toFixed(1)} km`;
}

export function formatDurationShort(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  return remHrs > 0 ? `${days}d ${remHrs}h` : `${days}d`;
}
