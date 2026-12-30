import type {
  GeoJsonFeature,
  GeoJsonFeatureCollection,
  GeoJsonPolygon,
  PresetPlace,
} from '../types/geo.ts';

const EARTH_RADIUS_M = 6371008.8;

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function haversineDistanceM(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

export function totalPathDistanceM(points: Array<{ lat: number; lng: number }>): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) {
    sum += haversineDistanceM(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
  }
  return sum;
}

export function initialBearingDeg(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lng2 - lng1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Spherical excess approximation for polygon area in square meters */
export function polygonAreaSqM(points: Array<{ lat: number; lng: number }>): number {
  if (points.length < 3) return 0;
  let total = 0;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    total += toRad(p2.lng - p1.lng) * (2 + Math.sin(toRad(p1.lat)) + Math.sin(toRad(p2.lat)));
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  if (meters < 100000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters / 1000).toLocaleString()} km`;
}

export function formatArea(sqMeters: number): string {
  if (!Number.isFinite(sqMeters) || sqMeters <= 0) return '—';
  if (sqMeters < 10000) return `${Math.round(sqMeters).toLocaleString()} m²`;
  if (sqMeters < 1000000) return `${(sqMeters / 10000).toFixed(2)} ha`;
  return `${(sqMeters / 1000000).toFixed(2)} km²`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 1) return '< 1 min';
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins} min`;
}

export function formatCoordDecimal(lat: number, lng: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lngDir = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${latDir} · ${Math.abs(lng).toFixed(4)}° ${lngDir}`;
}

export function toDms(value: number, pos: string, neg: string): string {
  const dir = value >= 0 ? pos : neg;
  const abs = Math.abs(value);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60;
  const min = Math.floor(minFloat);
  const sec = ((minFloat - min) * 60).toFixed(1);
  return `${deg}°${min}'${sec}"${dir}`;
}

export function formatCoordDms(lat: number, lng: number): string {
  return `${toDms(lat, 'N', 'S')} ${toDms(lng, 'E', 'W')}`;
}

export function parseCoordinatesInput(input: string): { lat: number; lng: number } | null {
  const trimmed = input.trim();
  // Decimal: "6.4541, 3.3947" or "6.4541 3.3947"
  const decimalMatch = trimmed.match(
    /^(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)$/,
  );
  if (decimalMatch) {
    const lat = Number(decimalMatch[1]);
    const lng = Number(decimalMatch[2]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng };
    }
  }
  // Cardinal decimal: "6.4541 N, 3.3947 E"
  const cardinalMatch = trimmed.match(
    /^(\d{1,2}(?:\.\d+)?)\s*°?\s*([NSns])\s*[,\s]\s*(\d{1,3}(?:\.\d+)?)\s*°?\s*([EWew])$/,
  );
  if (cardinalMatch) {
    const lat = Number(cardinalMatch[1]) * (cardinalMatch[2].toUpperCase() === 'S' ? -1 : 1);
    const lng = Number(cardinalMatch[3]) * (cardinalMatch[4].toUpperCase() === 'W' ? -1 : 1);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng };
    }
  }
  // DMS: 6°27'15"N 3°23'41"E
  const dmsMatch = trimmed.match(
    /^(\d{1,2})°\s*(\d{1,2})'\s*(\d{1,2}(?:\.\d+)?)"?\s*([NSns])\s*[,\s]\s*(\d{1,3})°\s*(\d{1,2})'\s*(\d{1,2}(?:\.\d+)?)"?\s*([EWew])$/,
  );
  if (dmsMatch) {
    let lat = Number(dmsMatch[1]) + Number(dmsMatch[2]) / 60 + Number(dmsMatch[3]) / 3600;
    let lng = Number(dmsMatch[5]) + Number(dmsMatch[6]) / 60 + Number(dmsMatch[7]) / 3600;
    if (dmsMatch[4].toUpperCase() === 'S') lat = -lat;
    if (dmsMatch[8].toUpperCase() === 'W') lng = -lng;
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng };
    }
  }
  return null;
}

/** Generate a circle polygon on Earth surface for GPS accuracy ring */
export function buildAccuracyCirclePolygon(
  lat: number,
  lng: number,
  radiusM: number,
  steps = 48,
): GeoJsonFeature<GeoJsonPolygon> {
  const coords: [number, number][] = [];
  const latRad = toRad(lat);
  const lngRad = toRad(lng);
  const angularDistance = Math.max(radiusM, 3) / EARTH_RADIUS_M;

  for (let i = 0; i <= steps; i++) {
    const bearing = (i / steps) * 2 * Math.PI;
    const pLat = Math.asin(
      Math.sin(latRad) * Math.cos(angularDistance) +
        Math.cos(latRad) * Math.sin(angularDistance) * Math.cos(bearing),
    );
    const pLng =
      lngRad +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(latRad),
        Math.cos(angularDistance) - Math.sin(latRad) * Math.sin(pLat),
      );
    coords.push([toDeg(pLng), toDeg(pLat)]);
  }

  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [coords],
    },
  };
}

/**
 * Compute real astronomical night-hemisphere polygon (solar terminator)
 * for any UTC date or fractional UTC hour override.
 */
export function buildSolarTerminatorGeoJson(
  hourOverrideUtc: number | null,
): GeoJsonFeatureCollection<GeoJsonPolygon> {
  const now = new Date();
  const date = new Date(now.getTime());
  if (hourOverrideUtc !== null) {
    const h = Math.floor(hourOverrideUtc);
    const m = Math.round((hourOverrideUtc - h) * 60);
    date.setUTCHours(h, m, 0, 0);
  }

  // Day of year
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = (date.getTime() - startOfYear) / 86400000;
  // Approximate solar declination in degrees
  const declDeg = -23.44 * Math.cos(toRad((360 / 365) * (dayOfYear + 10)));
  const declRad = toRad(declDeg);

  // Subsolar longitude
  const utcHours =
    date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const subsolarLng = ((((12 - utcHours) * 15 + 180) % 360) + 360) % 360 - 180;

  // Build terminator boundary line across -180..180 longitude
  const terminatorCoords: [number, number][] = [];
  for (let lng = -180; lng <= 180; lng += 3) {
    const ha = toRad(lng - subsolarLng);
    let latDeg = 0;
    if (Math.abs(Math.tan(declRad)) > 1e-6) {
      latDeg = toDeg(Math.atan(-Math.cos(ha) / Math.tan(declRad)));
    } else {
      latDeg = Math.cos(ha) >= 0 ? -89.5 : 89.5;
    }
    terminatorCoords.push([lng, Math.max(-85, Math.min(85, latDeg))]);
  }

  // Which pole is in darkness?
  const nightPoleLat = declDeg >= 0 ? -85 : 85;
  const polyCoords: [number, number][] = [
    ...terminatorCoords,
    [180, nightPoleLat],
    [-180, nightPoleLat],
    terminatorCoords[0],
  ];

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { subsolarLng, declDeg },
        geometry: {
          type: 'Polygon',
          coordinates: [polyCoords],
        },
      },
    ],
  };
}

export const PRESET_PLACES: PresetPlace[] = [
  {
    id: 'earth',
    name: 'Planet Earth',
    region: 'Orbital View',
    lat: 12.0,
    lng: 12.0,
    zoom: 1.85,
    pitch: 0,
    bearing: 0,
    globe: true,
    description: 'Full 3D rotating planetary perspective with day/night illumination.',
  },
  {
    id: 'nigeria',
    name: 'Nigeria',
    region: 'West Africa',
    lat: 9.082,
    lng: 8.6753,
    zoom: 5.7,
    pitch: 12,
    bearing: 0,
    description: 'Country-level view across states, coastlines, highways, and terrain.',
  },
  {
    id: 'lagos',
    name: 'Lagos',
    region: 'Nigeria · Victoria Island',
    lat: 6.4541,
    lng: 3.3947,
    zoom: 12.8,
    pitch: 45,
    bearing: -15,
    description: 'Explore Lagos Lagoon, Victoria Island, Third Mainland Bridge, and Eko Atlantic.',
  },
  {
    id: 'victoria-island',
    name: 'Eko Atlantic & VI',
    region: 'Lagos 3D District',
    lat: 6.4253,
    lng: 3.4219,
    zoom: 15.6,
    pitch: 60,
    bearing: 28,
    description: 'High-zoom 3D city exploration across coastal towers and road corridors.',
  },
  {
    id: 'abuja',
    name: 'Abuja & Aso Rock',
    region: 'Nigeria · FCT',
    lat: 9.0765,
    lng: 7.3986,
    zoom: 12.5,
    pitch: 48,
    bearing: 15,
    description: 'Federal capital urban grid beside the Aso Rock monolith and hills.',
  },
  {
    id: 'everest',
    name: 'Mount Everest',
    region: 'Himalayas · Nepal / Tibet',
    lat: 27.9881,
    lng: 86.925,
    zoom: 11.8,
    pitch: 66,
    bearing: -40,
    description: '3D terrain elevation relief across the world’s highest mountain ridge.',
  },
  {
    id: 'manhattan',
    name: 'Lower Manhattan',
    region: 'New York · USA',
    lat: 40.7081,
    lng: -74.0112,
    zoom: 15.5,
    pitch: 62,
    bearing: 32,
    description: 'Dense 3D building extrusions and street network exploration.',
  },
  {
    id: 'tokyo',
    name: 'Tokyo Bay',
    region: 'Japan',
    lat: 35.6595,
    lng: 139.7454,
    zoom: 14.3,
    pitch: 58,
    bearing: -20,
    description: 'High-density urban infrastructure and waterfront landmarks.',
  },
];

export const MAP_ATTRIBUTION_INFO = {
  googleMaps3D: {
    name: 'Google Maps Platform (Photorealistic 3D & Satellite)',
    coverage: 'Global high-resolution satellite imagery with photorealistic 3D buildings & terrain in supported cities',
    freshness: 'Continuously updated by Google Earth & Aerial Imagery pipelines',
    note: 'Photorealistic 3D mesh coverage varies by region; areas without 3D buildings gracefully show satellite imagery & terrain.',
  },
  satellite: {
    name: 'Esri World Imagery',
    coverage: 'Global mosaic (0.3–1 m in major cities, 15 m rural)',
    freshness: 'Rolling multi-year updates (typically 2020–2025 depending on region)',
    note: 'Used as fallback imagery when Google Maps Platform is disabled or offline.',
  },
  standard: {
    name: 'OpenFreeMap (OpenStreetMap)',
    coverage: 'Global community-mapped roads, buildings, POIs, and boundaries',
    freshness: 'Weekly vector tile rebuilds',
    note: 'Building heights reflect available OSM tags; unmapped regions show footprint defaults.',
  },
  terrain: {
    name: 'AWS Terrain Tiles (Terrarium DEM)',
    coverage: 'Global SRTM + GMTED + regional high-res LiDAR blends',
    freshness: 'Static elevation baseline (updated periodically)',
    note: 'Supports live 3D relief shading and vertical exaggeration in Open Globe mode.',
  },
  routing: {
    name: 'FOSSGIS OSRM Routing',
    coverage: 'Global OpenStreetMap road, foot, and cycle networks',
    freshness: 'Regularly synced with OSM road geometry',
    note: 'Turn-by-turn durations reflect free-flow estimates, not live traffic jams.',
  },
  street: {
    name: 'Mapillary / Wikimedia Commons',
    coverage: 'Varies sharply by city and landmark',
    freshness: 'Contributor-uploaded capture dates shown per image',
    note: 'No simulated panoramas are shown where licensed imagery is unavailable.',
  },
};
