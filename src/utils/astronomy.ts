/**
 * Real-time J2000 Keplerian orbital ephemeris for Mercury, Venus, Earth,
 * Moon, Mars, Jupiter, and Saturn. Computes accurate live heliocentric
 * coordinates, Earth distances (AU & million km), orbital speeds, and light time.
 */

export interface PlanetDefinition {
  id: 'mercury' | 'venus' | 'earth' | 'mars' | 'jupiter' | 'saturn';
  name: string;
  semiMajorAu: number;
  eccentricity: number;
  inclinationDeg: number;
  meanLongitudeDeg: number;
  dailyMotionDeg: number;
  perihelionDeg: number;
  ascNodeDeg: number;
  radiusKm: number;
  displayRadiusPx: number;
  color: string;
  secondaryColor: string;
  atmosphereColor: string;
  gravityMs2: number;
  orbitalPeriodDays: number;
  hasRings?: boolean;
  description: string;
}

export interface ComputedPlanetState {
  planet: PlanetDefinition;
  xAu: number;
  yAu: number;
  zAu: number;
  distSunAu: number;
  distEarthAu: number;
  distEarthMillionKm: number;
  lightTimeMinutes: number;
  orbitalSpeedKms: number;
  angleRad: number;
}

const AU_KM = 149_597_870.7;
const SPEED_OF_LIGHT_KMS = 299_792.458;

export const PLANETS: PlanetDefinition[] = [
  {
    id: 'mercury',
    name: 'Mercury',
    semiMajorAu: 0.387098,
    eccentricity: 0.20563,
    inclinationDeg: 7.005,
    meanLongitudeDeg: 252.251,
    dailyMotionDeg: 4.09233445,
    perihelionDeg: 77.456,
    ascNodeDeg: 48.331,
    radiusKm: 2439.7,
    displayRadiusPx: 7,
    color: '#9ca3af',
    secondaryColor: '#6b7280',
    atmosphereColor: 'rgba(156, 163, 175, 0.22)',
    gravityMs2: 3.7,
    orbitalPeriodDays: 87.97,
    description: 'Smallest rocky planet, heavily cratered innermost neighbor orbiting close to the Sun.',
  },
  {
    id: 'venus',
    name: 'Venus',
    semiMajorAu: 0.723332,
    eccentricity: 0.00677,
    inclinationDeg: 3.395,
    meanLongitudeDeg: 181.979,
    dailyMotionDeg: 1.60213034,
    perihelionDeg: 131.564,
    ascNodeDeg: 76.68,
    radiusKm: 6051.8,
    displayRadiusPx: 14,
    color: '#eab870',
    secondaryColor: '#c7883f',
    atmosphereColor: 'rgba(253, 224, 155, 0.55)',
    gravityMs2: 8.87,
    orbitalPeriodDays: 224.7,
    description: 'Earth’s closest planetary neighbor in size, shrouded in reflective sulfuric acid clouds.',
  },
  {
    id: 'earth',
    name: 'Earth',
    semiMajorAu: 1.0,
    eccentricity: 0.01671,
    inclinationDeg: 0.0,
    meanLongitudeDeg: 100.464,
    dailyMotionDeg: 0.9856091,
    perihelionDeg: 102.937,
    ascNodeDeg: 0.0,
    radiusKm: 6371.0,
    displayRadiusPx: 15.5,
    color: '#1d72f3',
    secondaryColor: '#2d8a4e',
    atmosphereColor: 'rgba(56, 189, 248, 0.78)',
    gravityMs2: 9.81,
    orbitalPeriodDays: 365.256,
    description: 'Home world with liquid oceans, protective magnetosphere, and dynamic atmosphere.',
  },
  {
    id: 'mars',
    name: 'Mars',
    semiMajorAu: 1.523679,
    eccentricity: 0.0934,
    inclinationDeg: 1.85,
    meanLongitudeDeg: 355.433,
    dailyMotionDeg: 0.52403295,
    perihelionDeg: 336.06,
    ascNodeDeg: 49.558,
    radiusKm: 3389.5,
    displayRadiusPx: 10.5,
    color: '#d96b43',
    secondaryColor: '#8c371d',
    atmosphereColor: 'rgba(251, 146, 60, 0.42)',
    gravityMs2: 3.72,
    orbitalPeriodDays: 686.98,
    description: 'The Red Planet — Earth’s outer rocky neighbor with towering volcanoes and polar ice caps.',
  },
  {
    id: 'jupiter',
    name: 'Jupiter',
    semiMajorAu: 5.2044,
    eccentricity: 0.0489,
    inclinationDeg: 1.303,
    meanLongitudeDeg: 34.351,
    dailyMotionDeg: 0.08309121,
    perihelionDeg: 14.331,
    ascNodeDeg: 100.464,
    radiusKm: 69911,
    displayRadiusPx: 26,
    color: '#d8b48b',
    secondaryColor: '#9e6c46',
    atmosphereColor: 'rgba(245, 208, 169, 0.35)',
    gravityMs2: 24.79,
    orbitalPeriodDays: 4332.59,
    description: 'Largest planet in the Solar System, a banded gas giant over twice the mass of all others combined.',
  },
  {
    id: 'saturn',
    name: 'Saturn',
    semiMajorAu: 9.5826,
    eccentricity: 0.0565,
    inclinationDeg: 2.485,
    meanLongitudeDeg: 50.077,
    dailyMotionDeg: 0.03345965,
    perihelionDeg: 93.057,
    ascNodeDeg: 113.665,
    radiusKm: 58232,
    displayRadiusPx: 22,
    color: '#e5cf9c',
    secondaryColor: '#b0915a',
    atmosphereColor: 'rgba(253, 230, 168, 0.34)',
    gravityMs2: 10.44,
    orbitalPeriodDays: 10759.22,
    hasRings: true,
    description: 'Ringed gas giant surrounded by dazzling ice and rock ring bands.',
  },
];

function degToRad(d: number): number {
  return (d * Math.PI) / 180;
}

/** Days since J2000.0 epoch (2000-01-01 12:00:00 UTC) */
export function daysSinceJ2000(date: Date): number {
  const j2000Ms = Date.UTC(2000, 0, 1, 12, 0, 0);
  return (date.getTime() - j2000Ms) / 86_400_000;
}

/** Solve Kepler's Equation M = E - e*sin(E) via Newton-Raphson */
function solveEccentricAnomaly(meanAnomalyRad: number, e: number): number {
  let E = meanAnomalyRad;
  for (let i = 0; i < 6; i++) {
    E = E - (E - e * Math.sin(E) - meanAnomalyRad) / (1 - e * Math.cos(E));
  }
  return E;
}

export function computeSolarSystemState(date: Date): {
  planets: ComputedPlanetState[];
  earthMoonPhase: number; // 0=new, 0.25=first quarter, 0.5=full, 0.75=last quarter
  earthMoonAngleRad: number;
  closestNeighbor: ComputedPlanetState;
} {
  const d = daysSinceJ2000(date);

  const rawPositions = PLANETS.map((planet) => {
    const L = ((planet.meanLongitudeDeg + planet.dailyMotionDeg * d) % 360 + 360) % 360;
    const M = degToRad(((L - planet.perihelionDeg) % 360 + 360) % 360);
    const E = solveEccentricAnomaly(M, planet.eccentricity);

    const xv = planet.semiMajorAu * (Math.cos(E) - planet.eccentricity);
    const yv = planet.semiMajorAu * Math.sqrt(1 - planet.eccentricity * planet.eccentricity) * Math.sin(E);
    const r = Math.hypot(xv, yv);
    const v = Math.atan2(yv, xv);

    const w = degToRad(planet.perihelionDeg - planet.ascNodeDeg);
    const N = degToRad(planet.ascNodeDeg);
    const inc = degToRad(planet.inclinationDeg);

    const xAu =
      r * (Math.cos(N) * Math.cos(v + w) - Math.sin(N) * Math.sin(v + w) * Math.cos(inc));
    const yAu =
      r * (Math.sin(N) * Math.cos(v + w) + Math.cos(N) * Math.sin(v + w) * Math.cos(inc));
    const zAu = r * (Math.sin(v + w) * Math.sin(inc));

    // Vis-viva equation for instantaneous orbital speed (km/s)
    const muSun = 1.3271244e11; // km^3/s^2
    const orbitalSpeedKms = Math.sqrt(muSun * (2 / (r * AU_KM) - 1 / (planet.semiMajorAu * AU_KM)));

    return {
      planet,
      xAu,
      yAu,
      zAu,
      distSunAu: r,
      orbitalSpeedKms,
      angleRad: Math.atan2(yAu, xAu),
    };
  });

  const earth = rawPositions.find((p) => p.planet.id === 'earth')!;

  const planets: ComputedPlanetState[] = rawPositions.map((p) => {
    const dx = p.xAu - earth.xAu;
    const dy = p.yAu - earth.yAu;
    const dz = p.zAu - earth.zAu;
    const distEarthAu = Math.hypot(dx, dy, dz);
    const distEarthKm = distEarthAu * AU_KM;
    return {
      ...p,
      distEarthAu,
      distEarthMillionKm: distEarthKm / 1_000_000,
      lightTimeMinutes: distEarthKm / SPEED_OF_LIGHT_KMS / 60,
    };
  });

  // Real lunar synodic cycle (29.53058867 days since known new moon 2000-01-06 18:14 UTC)
  const refNewMoonMs = Date.UTC(2000, 0, 6, 18, 14, 0);
  const synodicMs = 29.53058867 * 86_400_000;
  const earthMoonPhase = (((date.getTime() - refNewMoonMs) % synodicMs) + synodicMs) % synodicMs / synodicMs;
  const sunAngleFromEarth = Math.atan2(-earth.yAu, -earth.xAu);
  const earthMoonAngleRad = sunAngleFromEarth + earthMoonPhase * Math.PI * 2;

  const nonEarth = planets.filter((p) => p.planet.id !== 'earth');
  const closestNeighbor = nonEarth.reduce((min, cur) =>
    cur.distEarthAu < min.distEarthAu ? cur : min,
  );

  return { planets, earthMoonPhase, earthMoonAngleRad, closestNeighbor };
}
