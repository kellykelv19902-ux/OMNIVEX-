export interface UnifiedCameraState {
  lat: number;
  lng: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface UnifiedBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface CameraFlyOptions {
  lat: number;
  lng: number;
  zoom?: number;
  pitch?: number;
  bearing?: number;
  durationMs?: number;
}

export interface CameraEaseOptions {
  lat?: number;
  lng?: number;
  zoom?: number;
  pitch?: number;
  bearing?: number;
  durationMs?: number;
}

export interface FitBoundsOptions {
  west: number;
  south: number;
  east: number;
  north: number;
  paddingPx?: number;
  maxZoom?: number;
  durationMs?: number;
}

export interface EarthCameraController {
  flyTo: (opts: CameraFlyOptions) => void;
  easeTo: (opts: CameraEaseOptions) => void;
  jumpTo: (opts: CameraEaseOptions) => void;
  fitBounds: (opts: FitBoundsOptions) => void;
  zoomIn: (durationMs?: number) => void;
  zoomOut: (durationMs?: number) => void;
  getZoom: () => number;
  getBounds: () => UnifiedBounds | null;
  flyAround?: (opts: {
    lat: number;
    lng: number;
    rangeM?: number;
    tiltDeg?: number;
    headingDeg?: number;
    durationMs?: number;
    repeatCount?: number;
  }) => void;
  stopAnimation?: () => void;
}

const RANGE_AT_ZOOM_ZERO_M = 58_000_000;
export const MIN_MAP_ZOOM = 1.2;
export const MAX_MAP_ZOOM = 19.2;
export const MIN_3D_RANGE_M = 80;
export const MAX_3D_RANGE_M = 35_000_000;

/** Convert Web-Mercator-like zoom (1.2..19.2) to Google Map3D camera range in meters. */
export function zoomToRangeMeters(zoom: number): number {
  const clampedZoom = Math.max(MIN_MAP_ZOOM, Math.min(MAX_MAP_ZOOM, zoom));
  const raw = RANGE_AT_ZOOM_ZERO_M / Math.pow(2, clampedZoom);
  return Math.max(MIN_3D_RANGE_M, Math.min(MAX_3D_RANGE_M, raw));
}

/** Convert Google Map3D camera range in meters back to Web-Mercator-like zoom. */
export function rangeMetersToZoom(rangeM: number): number {
  const safeRange = Math.max(MIN_3D_RANGE_M, Math.min(MAX_3D_RANGE_M, rangeM));
  const z = Math.log2(RANGE_AT_ZOOM_ZERO_M / safeRange);
  return Math.max(MIN_MAP_ZOOM, Math.min(MAX_MAP_ZOOM, z));
}

/** Compute an approximate Google Map3D range to comfortably frame a bounding box. */
export function boundsToRangeMeters(
  west: number,
  south: number,
  east: number,
  north: number,
  paddingFactor = 1.45,
): number {
  const latSpanDeg = Math.max(0.002, Math.abs(north - south));
  let lngSpanDeg = Math.abs(east - west);
  if (lngSpanDeg > 180) lngSpanDeg = 360 - lngSpanDeg;
  lngSpanDeg = Math.max(0.002, lngSpanDeg);

  const midLatRad = (((north + south) / 2) * Math.PI) / 180;
  const latSpanM = latSpanDeg * 111_320;
  const lngSpanM = lngSpanDeg * 111_320 * Math.max(0.2, Math.cos(midLatRad));
  const maxSpanM = Math.max(latSpanM, lngSpanM);
  return Math.max(MIN_3D_RANGE_M, Math.min(MAX_3D_RANGE_M, maxSpanM * paddingFactor * 1.15));
}

/** Detect WebGL2 availability (needed for Google Photorealistic 3D Maps). */
export function supportsWebGL2(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    return Boolean(gl);
  } catch {
    return false;
  }
}

/** Normalize bearing/heading into [-180, 180] degrees. */
export function normalizeHeadingDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let h = ((deg + 180) % 360 + 360) % 360 - 180;
  if (h === -180) h = 180;
  return h;
}
