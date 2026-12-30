import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';
import type { MapBaseStyle } from '../types/geo.ts';

export const OPENFREEMAP_TILES_URL = 'https://tiles.openfreemap.org/planet';
export const OPENFREEMAP_GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
export const ESRI_SATELLITE_TILES =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const CARTO_DARK_TILES =
  'https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png';
export const AWS_TERRARIUM_DEM_TILES =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

/** Compute directional light position from live/override UTC hour for realistic sun angle */
export function computeSolarLightPosition(hourOverrideUtc: number | null): [number, number, number] {
  const now = new Date();
  const utcHours =
    hourOverrideUtc !== null
      ? hourOverrideUtc
      : now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600;
  // Sweep sun azimuth smoothly across the sky over 24 hours
  const azimuth = ((utcHours / 24) * 360 + 90) % 360;
  // Elevation angle peaks around solar noon
  const polar = 32 + Math.abs(Math.cos((utcHours / 24) * Math.PI * 2)) * 28;
  return [1.45, azimuth, polar];
}

export function buildTrackNovaStyle(opts: {
  baseStyle: MapBaseStyle;
  showBuildings3D: boolean;
  showBoundaries: boolean;
  showLabels: boolean;
  showTerrain: boolean;
  is3DGlobe: boolean;
  lowBandwidth: boolean;
  showTraffic: boolean;
  trafficTileUrl?: string;
  dayNightHourUtc?: number | null;
}): StyleSpecification {
  const isSat = opts.baseStyle === 'satellite';
  const isHybrid = opts.baseStyle === 'hybrid';
  const isDark = opts.baseStyle === 'dark';
  const isTerrain = opts.baseStyle === 'terrain';
  const isStandard = opts.baseStyle === 'standard';

  const satOrHybrid = isSat || isHybrid;
  const darkLabels = satOrHybrid || isDark;

  const layers: LayerSpecification[] = [];

  // Deep ocean / orbital canvas background
  layers.push({
    id: 'background',
    type: 'background',
    paint: {
      'background-color': isDark
        ? '#05080f'
        : satOrHybrid
          ? '#041224'
          : isTerrain
            ? '#d9e3d4'
            : '#e8edf2',
    },
  });

  // Base raster layers
  if (satOrHybrid) {
    layers.push({
      id: 'esri-satellite',
      type: 'raster',
      source: 'esri-satellite',
      paint: {
        'raster-opacity': 1,
        'raster-fade-duration': 80,
        'raster-resampling': 'linear',
        'raster-contrast': 0.12,
        'raster-saturation': 0.18,
        'raster-brightness-min': 0.05,
        'raster-brightness-max': 1.0,
      },
    });
  } else if (isDark) {
    layers.push({
      id: 'carto-dark',
      type: 'raster',
      source: 'carto-dark',
      paint: { 'raster-opacity': 1, 'raster-fade-duration': 150 },
    });
  } else {
    layers.push(
      {
        id: 'landcover-wood',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest']]],
        paint: {
          'fill-color': isTerrain ? '#b4d0a3' : '#cee2c2',
          'fill-opacity': isTerrain ? 0.78 : 0.65,
        },
      },
      {
        id: 'landcover-grass',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'class'], ['literal', ['grass', 'wetland']]],
        paint: {
          'fill-color': isTerrain ? '#c8ddb9' : '#dcebd2',
          'fill-opacity': 0.6,
        },
      },
      {
        id: 'landcover-sand',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'sand'],
        paint: { 'fill-color': '#ece0bf', 'fill-opacity': 0.65 },
      },
      {
        id: 'landuse-residential',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'landuse',
        filter: ['in', ['get', 'class'], ['literal', ['residential', 'commercial', 'industrial']]],
        paint: {
          'fill-color': [
            'match',
            ['get', 'class'],
            'commercial',
            '#e9e2e6',
            'industrial',
            '#e1e3e6',
            '#dfe3e8',
          ],
          'fill-opacity': isTerrain ? 0.3 : 0.55,
        },
      },
      {
        id: 'park-fill',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'park',
        paint: {
          'fill-color': isTerrain ? '#b0d1a0' : '#c3e0b3',
          'fill-opacity': 0.7,
        },
      },
      {
        id: 'water-fill',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'water',
        paint: {
          'fill-color': isTerrain ? '#7eaed3' : '#8ec0e8',
        },
      },
      {
        id: 'waterway-line',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'waterway',
        paint: {
          'line-color': isTerrain ? '#74a5cc' : '#83b5e0',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.7, 14, 3.2],
        },
      },
    );
  }

  // Real terrain hillshade relief (only on vector styles so real satellite imagery stays crisp & bright)
  if ((isTerrain || (opts.showTerrain && isStandard)) && !opts.lowBandwidth) {
    layers.push({
      id: 'terrain-hillshade',
      type: 'hillshade',
      source: 'terrain-dem',
      paint: {
        'hillshade-exaggeration': isTerrain ? 0.62 : 0.28,
        'hillshade-shadow-color': '#334155',
        'hillshade-highlight-color': '#ffffff',
        'hillshade-accent-color': isTerrain ? '#64748b' : '#475569',
      },
    });
  }

  // Roads & highways (Standard, Terrain, and Hybrid overlay)
  if (isStandard || isTerrain || isHybrid) {
    const roadOpacity = isHybrid ? 0.9 : 1;
    layers.push(
      {
        id: 'aeroway-runway',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'aeroway',
        minzoom: 10,
        filter: ['in', ['get', 'class'], ['literal', ['runway', 'taxiway']]],
        paint: {
          'line-color': isHybrid ? '#e2e8f0' : '#cbd5e1',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 16, 16],
          'line-opacity': isHybrid ? 0.55 : 1,
        },
      },
      {
        id: 'road-minor',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'transportation',
        minzoom: 12,
        filter: ['in', ['get', 'class'], ['literal', ['minor', 'service', 'track', 'path']]],
        paint: {
          'line-color': isHybrid ? 'rgba(241, 245, 249, 0.52)' : '#f8fafc',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.7, 16, 5],
          'line-opacity': isHybrid ? 0.68 : 0.95,
        },
      },
      {
        id: 'road-secondary-casing',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'transportation',
        minzoom: 8,
        filter: ['in', ['get', 'class'], ['literal', ['secondary', 'tertiary']]],
        paint: {
          'line-color': isHybrid ? 'rgba(10, 14, 24, 0.72)' : '#cbd5e1',
          'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.4, 15, 8],
          'line-opacity': roadOpacity,
        },
      },
      {
        id: 'road-secondary',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'transportation',
        minzoom: 8,
        filter: ['in', ['get', 'class'], ['literal', ['secondary', 'tertiary']]],
        paint: {
          'line-color': isHybrid ? '#e2e8f0' : '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.9, 15, 6],
          'line-opacity': roadOpacity,
        },
      },
      {
        id: 'road-primary-casing',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'transportation',
        minzoom: 5,
        filter: ['in', ['get', 'class'], ['literal', ['primary', 'trunk', 'motorway']]],
        paint: {
          'line-color': isHybrid ? 'rgba(2, 6, 23, 0.8)' : '#94a3b8',
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1.2, 15, 11],
          'line-opacity': roadOpacity,
        },
      },
      {
        id: 'road-primary',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'transportation',
        minzoom: 5,
        filter: ['in', ['get', 'class'], ['literal', ['primary', 'trunk', 'motorway']]],
        paint: {
          'line-color': [
            'match',
            ['get', 'class'],
            'motorway',
            isHybrid ? '#60a5fa' : '#f59e0b',
            'trunk',
            isHybrid ? '#93c5fd' : '#fbbf24',
            isHybrid ? '#e2e8f0' : '#fef3c7',
          ],
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.7, 15, 8.2],
          'line-opacity': roadOpacity,
        },
      },
    );
  }

  // Optional real traffic tile overlay
  if (opts.showTraffic && opts.trafficTileUrl) {
    layers.push({
      id: 'traffic-flow',
      type: 'raster',
      source: 'traffic-flow',
      paint: { 'raster-opacity': 0.78 },
    });
  }

  // 2D Building footprints
  if ((isStandard || isTerrain || isHybrid) && !opts.showBuildings3D) {
    layers.push({
      id: 'building-2d',
      type: 'fill',
      source: 'openfreemap',
      'source-layer': 'building',
      minzoom: 13,
      paint: {
        'fill-color': isHybrid ? 'rgba(226, 232, 240, 0.25)' : '#cbd5e1',
        'fill-outline-color': isHybrid ? 'rgba(248, 250, 252, 0.45)' : '#94a3b8',
        'fill-opacity': isHybrid ? 0.6 : 0.75,
      },
    });
  }

  // Real 3D extruded buildings with architectural daylight gradient shading
  if (opts.showBuildings3D && !opts.lowBandwidth) {
    layers.push({
      id: 'building-3d',
      type: 'fill-extrusion',
      source: 'openfreemap',
      'source-layer': 'building',
      minzoom: 13,
      paint: {
        'fill-extrusion-color': darkLabels
          ? [
              'interpolate',
              ['linear'],
              ['coalesce', ['get', 'render_height'], 12],
              0,
              '#cbd5e1',
              25,
              '#94a3b8',
              70,
              '#64748b',
              140,
              '#7ea2c9',
              260,
              '#dbeafe',
            ]
          : [
              'interpolate',
              ['linear'],
              ['coalesce', ['get', 'render_height'], 12],
              0,
              '#e2e8f0',
              30,
              '#cbd5e1',
              85,
              '#94a3b8',
              180,
              '#64748b',
            ],
        'fill-extrusion-height': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13,
          0,
          13.7,
          ['coalesce', ['get', 'render_height'], 10],
        ],
        'fill-extrusion-base': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13,
          0,
          13.7,
          ['coalesce', ['get', 'render_min_height'], 0],
        ],
        'fill-extrusion-opacity': isSat ? 0.86 : isHybrid ? 0.88 : 0.92,
      },
    });
  }

  // Crisp country & state boundaries (high contrast against satellite globe)
  if (opts.showBoundaries) {
    layers.push(
      {
        id: 'boundary-state',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'boundary',
        minzoom: 3,
        filter: ['==', ['get', 'admin_level'], 4],
        paint: {
          'line-color': darkLabels ? 'rgba(226, 232, 240, 0.42)' : 'rgba(71, 85, 105, 0.45)',
          'line-width': 0.9,
          'line-dasharray': [3, 2],
        },
      },
      {
        id: 'boundary-country-glow',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'boundary',
        filter: ['==', ['get', 'admin_level'], 2],
        paint: {
          'line-color': darkLabels ? 'rgba(255, 255, 255, 0.25)' : 'rgba(30, 41, 59, 0.15)',
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 2.2, 6, 4.2],
        },
      },
      {
        id: 'boundary-country',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'boundary',
        filter: ['==', ['get', 'admin_level'], 2],
        paint: {
          'line-color': darkLabels ? 'rgba(248, 250, 252, 0.88)' : 'rgba(30, 41, 59, 0.72)',
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.85, 6, 1.85],
        },
      },
    );
  }

  // Geographic labels (countries, capitals/cities, neighborhoods, roads, POIs)
  if (opts.showLabels) {
    const textColor = darkLabels ? '#f8fafc' : '#0f172a';
    const haloColor = darkLabels ? 'rgba(2, 6, 23, 0.92)' : 'rgba(255, 255, 255, 0.92)';

    layers.push(
      {
        id: 'road-labels',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'transportation_name',
        minzoom: 12,
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12, 10, 16, 13],
        },
        paint: {
          'text-color': darkLabels ? '#e2e8f0' : '#334155',
          'text-halo-color': haloColor,
          'text-halo-width': 1.4,
        },
      },
      {
        id: 'poi-labels',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'poi',
        minzoom: 14,
        filter: [
          'in',
          ['get', 'class'],
          [
            'literal',
            [
              'hospital',
              'school',
              'college',
              'university',
              'restaurant',
              'cafe',
              'attraction',
              'museum',
              'park',
              'bank',
              'pharmacy',
              'fuel',
              'bus',
              'rail',
              'lodging',
            ],
          ],
        ],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
          'text-max-width': 9,
          'text-padding': 4,
        },
        paint: {
          'text-color': darkLabels ? '#bfdbfe' : '#1e3a5f',
          'text-halo-color': haloColor,
          'text-halo-width': 1.5,
        },
      },
      {
        id: 'place-neighbourhood',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'place',
        minzoom: 11,
        filter: ['in', ['get', 'class'], ['literal', ['suburb', 'neighbourhood', 'quarter']]],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10, 15, 13],
          'text-letter-spacing': 0.06,
        },
        paint: {
          'text-color': darkLabels ? '#cbd5e1' : '#475569',
          'text-halo-color': haloColor,
          'text-halo-width': 1.4,
        },
      },
      {
        id: 'place-city',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'place',
        minzoom: 2.8,
        filter: ['in', ['get', 'class'], ['literal', ['city', 'town']]],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            2.8,
            ['match', ['get', 'class'], 'city', 10.5, 8],
            6,
            ['match', ['get', 'class'], 'city', 13, 10],
            12,
            ['match', ['get', 'class'], 'city', 17, 13],
          ],
          'text-max-width': 8,
        },
        paint: {
          'text-color': darkLabels ? '#e2e8f0' : '#0f172a',
          'text-halo-color': haloColor,
          'text-halo-width': 1.7,
        },
      },
      {
        id: 'place-country',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'place',
        minzoom: 1,
        maxzoom: 8,
        filter: ['==', ['get', 'class'], 'country'],
        layout: {
          'text-field': ['upcase', ['coalesce', ['get', 'name:en'], ['get', 'name']]],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 1, 9.5, 4.5, 13.5, 7.5, 17],
          'text-letter-spacing': 0.14,
          'text-max-width': 8,
        },
        paint: {
          'text-color': textColor,
          'text-halo-color': haloColor,
          'text-halo-width': 2.0,
        },
      },
    );
  }

  const sources: StyleSpecification['sources'] = {
    openfreemap: {
      type: 'vector',
      url: OPENFREEMAP_TILES_URL,
      maxzoom: 14,
    },
    'esri-satellite': {
      type: 'raster',
      tiles: [ESRI_SATELLITE_TILES],
      // Use 128px logical tileSize on full quality to pull zoom+1 tiles for crisp Retina/HiDPI clarity
      tileSize: opts.lowBandwidth ? 256 : 128,
      maxzoom: 19,
    },
    'carto-dark': {
      type: 'raster',
      tiles: [CARTO_DARK_TILES],
      tileSize: 256,
      maxzoom: 19,
    },
    'terrain-dem': {
      type: 'raster-dem',
      tiles: [AWS_TERRARIUM_DEM_TILES],
      tileSize: 256,
      maxzoom: 15,
      encoding: 'terrarium',
    },
  };

  if (opts.showTraffic && opts.trafficTileUrl) {
    sources['traffic-flow'] = {
      type: 'raster',
      tiles: [opts.trafficTileUrl],
      tileSize: 256,
      maxzoom: 18,
    };
  }

  return {
    version: 8,
    name: `OMNIVEX (${opts.baseStyle})`,
    glyphs: OPENFREEMAP_GLYPHS,
    projection: {
      type: opts.is3DGlobe ? 'globe' : 'mercator',
    },
    ...(opts.is3DGlobe
      ? {
          sky: {
            'sky-color': '#02050c',
            'horizon-color': '#1e90ff',
            'fog-color': '#051128',
            'sky-horizon-blend': 0.55,
            'horizon-fog-blend': 0.18,
            'fog-ground-blend': 0.14,
            'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 3.8, 0.55, 6.5, 0],
          },
        }
      : {}),
    light: {
      anchor: 'viewport',
      color: '#fffdf8',
      intensity: 0.58,
      position: computeSolarLightPosition(opts.dayNightHourUtc ?? null),
    },
    sources,
    layers,
  };
}

/**
 * High-contrast dark charcoal + electric cyan street minimap style
 * for the Street-Level Split-Screen & Picture-in-Picture navigator.
 */
export function buildStreetMiniMapStyle(mode: 'cyan' | 'satellite'): StyleSpecification {
  if (mode === 'satellite') {
    return {
      version: 8,
      glyphs: OPENFREEMAP_GLYPHS,
      sources: {
        esri: {
          type: 'raster',
          tiles: [ESRI_SATELLITE_TILES],
          tileSize: 128,
          maxzoom: 19,
        },
        openfreemap: {
          type: 'vector',
          url: OPENFREEMAP_TILES_URL,
          maxzoom: 14,
        },
      },
      layers: [
        {
          id: 'esri-bg',
          type: 'raster',
          source: 'esri',
          paint: {
            'raster-contrast': 0.1,
            'raster-saturation': 0.15,
            'raster-brightness-min': 0.04,
            'raster-fade-duration': 80,
          },
        },
        {
          id: 'mini-roads-sat',
          type: 'line',
          source: 'openfreemap',
          'source-layer': 'transportation',
          minzoom: 11,
          paint: {
            'line-color': 'rgba(56, 189, 248, 0.75)',
            'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 16, 4.5],
          },
        },
        {
          id: 'mini-road-labels-sat',
          type: 'symbol',
          source: 'openfreemap',
          'source-layer': 'transportation_name',
          minzoom: 13,
          layout: {
            'symbol-placement': 'line',
            'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
            'text-font': ['Noto Sans Regular'],
            'text-size': 10,
          },
          paint: {
            'text-color': '#ffffff',
            'text-halo-color': 'rgba(0,0,0,0.9)',
            'text-halo-width': 1.4,
          },
        },
      ],
    };
  }

  return {
    version: 8,
    glyphs: OPENFREEMAP_GLYPHS,
    sources: {
      openfreemap: {
        type: 'vector',
        url: OPENFREEMAP_TILES_URL,
        maxzoom: 14,
      },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#05080f' } },
      {
        id: 'park',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'park',
        paint: { 'fill-color': '#0b1e23' },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'water',
        paint: { 'fill-color': '#071b30' },
      },
      {
        id: 'buildings',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'building',
        minzoom: 13,
        paint: {
          'fill-color': '#10212b',
          'fill-outline-color': 'rgba(34, 211, 238, 0.35)',
        },
      },
      {
        id: 'roads-minor',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: ['in', ['get', 'class'], ['literal', ['minor', 'service', 'track', 'path']]],
        paint: {
          'line-color': 'rgba(34, 211, 238, 0.55)',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.8, 16, 3.2],
        },
      },
      {
        id: 'roads-major',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'transportation',
        minzoom: 9,
        filter: ['in', ['get', 'class'], ['literal', ['primary', 'trunk', 'motorway', 'secondary', 'tertiary']]],
        paint: {
          'line-color': '#22d3ee',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.1, 16, 5.2],
        },
      },
      {
        id: 'road-labels',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'transportation_name',
        minzoom: 12,
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': 10,
        },
        paint: {
          'text-color': '#e0f2fe',
          'text-halo-color': 'rgba(2, 6, 23, 0.92)',
          'text-halo-width': 1.5,
        },
      },
      {
        id: 'places',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'place',
        minzoom: 9,
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': 11,
        },
        paint: {
          'text-color': '#f8fafc',
          'text-halo-color': 'rgba(2, 6, 23, 0.95)',
          'text-halo-width': 1.7,
        },
      },
    ],
  };
}
