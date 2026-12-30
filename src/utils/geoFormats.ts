import type {
  CustomMarker,
  GeoJsonFeature,
  GeoJsonFeatureCollection,
  GeoJsonGeometry,
  GeoPoint,
  LocationHistoryPoint,
  SavedRoute,
} from '../types/geo.ts';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeFileName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'omnivex-export'
  );
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------
// Parsing: GeoJSON, KML, GPX -> Normalized GeoJSON FeatureCollection
// ---------------------------------------------------------------------------
function parseCoordTuples(raw: string): number[][] {
  return raw
    .trim()
    .split(/\s+/)
    .map((token) => {
      const parts = token.split(',').map(Number);
      if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
        return parts.length >= 3 && Number.isFinite(parts[2])
          ? [parts[0], parts[1], parts[2]]
          : [parts[0], parts[1]];
      }
      return null;
    })
    .filter((c): c is number[] => c !== null);
}

const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_FEATURES = 5000;
const ALLOWED_IMPORT_EXT = /\.(geojson|json|kml|gpx)$/i;

function sanitizeProperties(raw: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (typeof v === 'string') clean[k] = v.slice(0, 500);
    else if (typeof v === 'number' || typeof v === 'boolean' || v === null) clean[k] = v;
  }
  return clean;
}

function rejectDangerousXml(xmlText: string): void {
  if (/<!\s*(ENTITY|DOCTYPE)/i.test(xmlText)) {
    throw new Error('Blocked unsafe XML declaration inside uploaded file.');
  }
}

function isValidCoordTuple(coord: number[]): boolean {
  const [lng, lat] = coord;
  return (
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

function parseKmlDocument(xmlText: string): GeoJsonFeatureCollection {
  rejectDangerousXml(xmlText);
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Invalid KML XML file.');
  }

  const features: Array<GeoJsonFeature<GeoJsonGeometry>> = [];
  const placemarks = Array.from(doc.getElementsByTagName('Placemark'));

  for (const pm of placemarks) {
    const name = pm.getElementsByTagName('name')[0]?.textContent?.trim() || 'Placemark';
    const desc = pm.getElementsByTagName('description')[0]?.textContent?.trim() || '';

    const points = Array.from(pm.getElementsByTagName('Point'));
    for (const pt of points) {
      const coordText = pt.getElementsByTagName('coordinates')[0]?.textContent || '';
      const coords = parseCoordTuples(coordText);
      if (coords[0]) {
        features.push({
          type: 'Feature',
          properties: { name, description: desc },
          geometry: { type: 'Point', coordinates: coords[0] },
        });
      }
    }

    const lines = Array.from(pm.getElementsByTagName('LineString'));
    for (const ln of lines) {
      const coordText = ln.getElementsByTagName('coordinates')[0]?.textContent || '';
      const coords = parseCoordTuples(coordText);
      if (coords.length >= 2) {
        features.push({
          type: 'Feature',
          properties: { name, description: desc },
          geometry: { type: 'LineString', coordinates: coords },
        });
      }
    }

    const polygons = Array.from(pm.getElementsByTagName('Polygon'));
    for (const pg of polygons) {
      const outer = pg.getElementsByTagName('outerBoundaryIs')[0] ?? pg;
      const coordText = outer.getElementsByTagName('coordinates')[0]?.textContent || '';
      const ring = parseCoordTuples(coordText);
      if (ring.length >= 3) {
        const first = ring[0];
        const last = ring[ring.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) {
          ring.push([...first]);
        }
        features.push({
          type: 'Feature',
          properties: { name, description: desc },
          geometry: { type: 'Polygon', coordinates: [ring] },
        });
      }
    }
  }

  return { type: 'FeatureCollection', features };
}

function parseGpxDocument(xmlText: string): GeoJsonFeatureCollection {
  rejectDangerousXml(xmlText);
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Invalid GPX XML file.');
  }

  const features: Array<GeoJsonFeature<GeoJsonGeometry>> = [];

  // Waypoints
  for (const wpt of Array.from(doc.getElementsByTagName('wpt'))) {
    const lat = Number(wpt.getAttribute('lat'));
    const lng = Number(wpt.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const name = wpt.getElementsByTagName('name')[0]?.textContent?.trim() || 'Waypoint';
    const eleText = wpt.getElementsByTagName('ele')[0]?.textContent;
    const ele = eleText ? Number(eleText) : NaN;
    features.push({
      type: 'Feature',
      properties: { name },
      geometry: {
        type: 'Point',
        coordinates: Number.isFinite(ele) ? [lng, lat, ele] : [lng, lat],
      },
    });
  }

  // Tracks
  for (const trk of Array.from(doc.getElementsByTagName('trk'))) {
    const name = trk.getElementsByTagName('name')[0]?.textContent?.trim() || 'Track';
    for (const seg of Array.from(trk.getElementsByTagName('trkseg'))) {
      const coords: number[][] = [];
      for (const pt of Array.from(seg.getElementsByTagName('trkpt'))) {
        const lat = Number(pt.getAttribute('lat'));
        const lng = Number(pt.getAttribute('lon'));
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const eleText = pt.getElementsByTagName('ele')[0]?.textContent;
        const ele = eleText ? Number(eleText) : NaN;
        coords.push(Number.isFinite(ele) ? [lng, lat, ele] : [lng, lat]);
      }
      if (coords.length >= 2) {
        features.push({
          type: 'Feature',
          properties: { name },
          geometry: { type: 'LineString', coordinates: coords },
        });
      }
    }
  }

  // Routes
  for (const rte of Array.from(doc.getElementsByTagName('rte'))) {
    const name = rte.getElementsByTagName('name')[0]?.textContent?.trim() || 'Route';
    const coords: number[][] = [];
    for (const pt of Array.from(rte.getElementsByTagName('rtept'))) {
      const lat = Number(pt.getAttribute('lat'));
      const lng = Number(pt.getAttribute('lon'));
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      coords.push([lng, lat]);
    }
    if (coords.length >= 2) {
      features.push({
        type: 'Feature',
        properties: { name },
        geometry: { type: 'LineString', coordinates: coords },
      });
    }
  }

  return { type: 'FeatureCollection', features };
}

function normalizeGeoJson(raw: unknown): GeoJsonFeatureCollection {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid GeoJSON object.');
  }
  const obj = raw as { type?: string; features?: unknown[]; geometry?: unknown; coordinates?: unknown; properties?: Record<string, unknown> };
  const features: Array<GeoJsonFeature<GeoJsonGeometry>> = [];

  const pushGeom = (geom: unknown, properties: Record<string, unknown> = {}) => {
    if (!geom || typeof geom !== 'object') return;
    const g = geom as { type?: string; coordinates?: unknown };
    if (g.type === 'Point' || g.type === 'LineString' || g.type === 'Polygon') {
      features.push({
        type: 'Feature',
        properties,
        geometry: g as GeoJsonGeometry,
      });
    } else if (g.type === 'MultiLineString' && Array.isArray(g.coordinates)) {
      for (const line of g.coordinates) {
        if (Array.isArray(line) && line.length >= 2) {
          features.push({
            type: 'Feature',
            properties,
            geometry: { type: 'LineString', coordinates: line as number[][] },
          });
        }
      }
    } else if (g.type === 'MultiPoint' && Array.isArray(g.coordinates)) {
      for (const pt of g.coordinates) {
        if (Array.isArray(pt) && pt.length >= 2) {
          features.push({
            type: 'Feature',
            properties,
            geometry: { type: 'Point', coordinates: pt as number[] },
          });
        }
      }
    } else if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
      for (const poly of g.coordinates) {
        if (Array.isArray(poly) && poly.length >= 1) {
          features.push({
            type: 'Feature',
            properties,
            geometry: { type: 'Polygon', coordinates: poly as number[][][] },
          });
        }
      }
    }
  };

  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    for (const f of obj.features.slice(0, MAX_IMPORT_FEATURES)) {
      if (f && typeof f === 'object') {
        const feat = f as { geometry?: unknown; properties?: Record<string, unknown> };
        pushGeom(feat.geometry, sanitizeProperties(feat.properties ?? {}));
      }
    }
  } else if (obj.type === 'Feature') {
    pushGeom(obj.geometry, sanitizeProperties(obj.properties ?? {}));
  } else {
    pushGeom(obj, {});
  }

  return { type: 'FeatureCollection', features };
}

export function parseGeoFile(filename: string, content: string): {
  format: 'geojson' | 'kml' | 'gpx';
  data: GeoJsonFeatureCollection;
  bounds: [number, number, number, number] | null;
} {
  if (!ALLOWED_IMPORT_EXT.test(filename.trim())) {
    throw new Error('Unsupported file type. Upload a .geojson, .json, .kml, or .gpx file.');
  }
  if (content.length > MAX_IMPORT_BYTES) {
    throw new Error('File exceeds the 5 MB safety limit.');
  }

  const lower = filename.toLowerCase();
  let format: 'geojson' | 'kml' | 'gpx' = 'geojson';
  let data: GeoJsonFeatureCollection;

  if (lower.endsWith('.kml') || content.trimStart().includes('<kml')) {
    format = 'kml';
    data = parseKmlDocument(content);
  } else if (lower.endsWith('.gpx') || content.trimStart().includes('<gpx')) {
    format = 'gpx';
    data = parseGpxDocument(content);
  } else {
    format = 'geojson';
    data = normalizeGeoJson(JSON.parse(content));
  }

  const safeFeatures = data.features.slice(0, MAX_IMPORT_FEATURES).filter((f) => {
    if (f.geometry.type === 'Point') return isValidCoordTuple(f.geometry.coordinates);
    if (f.geometry.type === 'LineString') {
      return f.geometry.coordinates.length >= 2 && f.geometry.coordinates.every(isValidCoordTuple);
    }
    if (f.geometry.type === 'Polygon') {
      return (
        f.geometry.coordinates.length >= 1 &&
        f.geometry.coordinates.every((ring) => ring.length >= 3 && ring.every(isValidCoordTuple))
      );
    }
    return false;
  });

  if (safeFeatures.length === 0) {
    throw new Error('No valid geographic points, lines, or polygons found in this file.');
  }
  data = { type: 'FeatureCollection', features: safeFeatures };

  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const expand = (coord: number[]) => {
    const [lng, lat] = coord;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    if (lng < west) west = lng;
    if (lng > east) east = lng;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  };

  for (const f of data.features) {
    if (f.geometry.type === 'Point') expand(f.geometry.coordinates);
    else if (f.geometry.type === 'LineString') f.geometry.coordinates.forEach(expand);
    else if (f.geometry.type === 'Polygon') f.geometry.coordinates.forEach((r) => r.forEach(expand));
  }

  const bounds: [number, number, number, number] | null =
    Number.isFinite(west) && Number.isFinite(south) ? [west, south, east, north] : null;

  return { format, data, bounds };
}

// ---------------------------------------------------------------------------
// Exporters: Markers, Routes, GPS History -> GeoJSON, KML, GPX
// ---------------------------------------------------------------------------
export function exportMarkersToGeoJSON(markers: CustomMarker[]): void {
  const fc: GeoJsonFeatureCollection = {
    type: 'FeatureCollection',
    features: markers.map((m) => ({
      type: 'Feature',
      properties: {
        title: m.title,
        description: m.description ?? '',
        category: m.category,
        elevationM: m.elevationM,
        color: m.color,
        createdAt: m.createdAt,
      },
      geometry: {
        type: 'Point',
        coordinates: m.elevationM !== null ? [m.lng, m.lat, m.elevationM] : [m.lng, m.lat],
      },
    })),
  };
  downloadTextFile('omnivex-places.geojson', JSON.stringify(fc, null, 2), 'application/geo+json');
}

export function exportMarkersToKML(markers: CustomMarker[]): void {
  const placemarks = markers
    .map(
      (m) => `  <Placemark>
    <name>${escapeXml(m.title)}</name>
    <description>${escapeXml(m.description || m.category)}</description>
    <Point><coordinates>${m.lng},${m.lat},${m.elevationM ?? 0}</coordinates></Point>
  </Placemark>`,
    )
    .join('\n');
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <name>OMNIVEX Saved Places</name>
${placemarks}
</Document>
</kml>`;
  downloadTextFile('omnivex-places.kml', kml, 'application/vnd.google-earth.kml+xml');
}

export function exportMarkersToGPX(markers: CustomMarker[]): void {
  const wpts = markers
    .map(
      (m) =>
        `  <wpt lat="${m.lat}" lon="${m.lng}">${
          m.elevationM !== null ? `<ele>${m.elevationM}</ele>` : ''
        }<name>${escapeXml(m.title)}</name>${
          m.description ? `<desc>${escapeXml(m.description)}</desc>` : ''
        }</wpt>`,
    )
    .join('\n');
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="OMNIVEX" xmlns="http://www.topografix.com/GPX/1/1">
${wpts}
</gpx>`;
  downloadTextFile('omnivex-places.gpx', gpx, 'application/gpx+xml');
}

export function exportRouteCoordinates(
  name: string,
  coordinates: number[][],
  format: 'geojson' | 'kml' | 'gpx',
): void {
  const slug = safeFileName(name);
  if (format === 'geojson') {
    const fc: GeoJsonFeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { name },
          geometry: { type: 'LineString', coordinates },
        },
      ],
    };
    downloadTextFile(`${slug}.geojson`, JSON.stringify(fc, null, 2), 'application/geo+json');
    return;
  }
  if (format === 'kml') {
    const coordStr = coordinates.map((c) => `${c[0]},${c[1]},${c[2] ?? 0}`).join(' ');
    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <name>${escapeXml(name)}</name>
  <Placemark>
    <name>${escapeXml(name)}</name>
    <LineString><tessellate>1</tessellate><coordinates>${coordStr}</coordinates></LineString>
  </Placemark>
</Document>
</kml>`;
    downloadTextFile(`${slug}.kml`, kml, 'application/vnd.google-earth.kml+xml');
    return;
  }
  const trkpts = coordinates
    .map((c) => `      <trkpt lat="${c[1]}" lon="${c[0]}">${c[2] !== undefined ? `<ele>${c[2]}</ele>` : ''}</trkpt>`)
    .join('\n');
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="OMNIVEX" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>${escapeXml(name)}</name><trkseg>
${trkpts}
  </trkseg></trk>
</gpx>`;
  downloadTextFile(`${slug}.gpx`, gpx, 'application/gpx+xml');
}

export function exportSavedRoute(route: SavedRoute, format: 'geojson' | 'kml' | 'gpx'): void {
  try {
    const geom = JSON.parse(route.geometryJson) as { coordinates?: number[][] };
    if (Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
      exportRouteCoordinates(route.name, geom.coordinates, format);
    }
  } catch {
    // Fallback to endpoints
    exportRouteCoordinates(
      route.name,
      [
        [route.originLng, route.originLat],
        [route.destLng, route.destLat],
      ],
      format,
    );
  }
}

export function exportHistoryToGPX(history: LocationHistoryPoint[]): void {
  const ordered = [...history].reverse();
  const trkpts = ordered
    .map(
      (p) =>
        `      <trkpt lat="${p.lat}" lon="${p.lng}">${
          p.altitudeM !== null ? `<ele>${p.altitudeM}</ele>` : ''
        }<time>${escapeXml(p.recordedAt)}</time></trkpt>`,
    )
    .join('\n');
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="OMNIVEX" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>OMNIVEX GPS History</name><trkseg>
${trkpts}
  </trkseg></trk>
</gpx>`;
  downloadTextFile('omnivex-gps-history.gpx', gpx, 'application/gpx+xml');
}

export function getPointsFromImportedGeo(data: GeoJsonFeatureCollection): GeoPoint[] {
  const pts: GeoPoint[] = [];
  for (const f of data.features) {
    if (f.geometry.type === 'Point') {
      const [lng, lat] = f.geometry.coordinates;
      pts.push({
        lat,
        lng,
        label: typeof f.properties?.['name'] === 'string' ? f.properties['name'] : undefined,
      });
    }
  }
  return pts;
}
