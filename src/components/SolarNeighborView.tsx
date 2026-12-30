import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Globe, Minus, Plus, RotateCcw, X } from 'lucide-react';
import {
  computeSolarSystemState,
  type ComputedPlanetState,
} from '../utils/astronomy.ts';

interface SolarNeighborViewProps {
  onClose: () => void;
}

type ViewMode = 'neighbors' | 'system';

/** Draw a photorealistically shaded 3D planet sphere with real sunlight direction */
function drawPlanetSphere(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  id: string,
  color: string,
  secondary: string,
  atmo: string,
  sunDirX: number,
  sunDirY: number,
  spinPhase: number,
  hasRings?: boolean,
) {
  ctx.save();

  // Back half of Saturn's rings
  if (hasRings) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.34);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 2.25, r * 0.62, 0, Math.PI, Math.PI * 2);
    ctx.strokeStyle = 'rgba(229, 207, 156, 0.52)';
    ctx.lineWidth = r * 0.34;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.72, r * 0.47, 0, Math.PI, Math.PI * 2);
    ctx.strokeStyle = 'rgba(180, 148, 92, 0.45)';
    ctx.lineWidth = r * 0.16;
    ctx.stroke();
    ctx.restore();
  }

  // Atmospheric outer glow
  const glow = ctx.createRadialGradient(x, y, r * 0.86, x, y, r * 1.48);
  glow.addColorStop(0, atmo);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, y, r * 1.48, 0, Math.PI * 2);
  ctx.fill();

  // Clip sphere surface
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();

  // Base planet gradient
  const baseGrad = ctx.createRadialGradient(
    x + sunDirX * r * 0.38,
    y + sunDirY * r * 0.38,
    r * 0.12,
    x,
    y,
    r * 1.15,
  );
  baseGrad.addColorStop(0, color);
  baseGrad.addColorStop(1, secondary);
  ctx.fillStyle = baseGrad;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);

  // Subtle surface details rotated by live spin phase
  const offset = (spinPhase % 1) * r * 2 - r;
  if (id === 'earth') {
    // Rotating stylized landmasses & cloud bands
    ctx.fillStyle = 'rgba(42, 138, 86, 0.72)';
    const patches = [
      { ox: -0.35, oy: -0.22, rx: 0.36, ry: 0.25 },
      { ox: -0.1, oy: 0.18, rx: 0.24, ry: 0.3 },
      { ox: 0.45, oy: -0.15, rx: 0.3, ry: 0.22 },
      { ox: 0.75, oy: 0.15, rx: 0.22, ry: 0.2 },
    ];
    for (const p of patches) {
      const px = x + (((p.ox * r + offset + r * 3) % (r * 2.4)) - r * 1.2);
      ctx.beginPath();
      ctx.ellipse(px, y + p.oy * r, p.rx * r, p.ry * r, 0.25, 0, Math.PI * 2);
      ctx.fill();
    }
    // Sahara ochre hint
    ctx.fillStyle = 'rgba(217, 159, 86, 0.55)';
    const sx = x + (((-0.18 * r + offset + r * 3) % (r * 2.4)) - r * 1.2);
    ctx.beginPath();
    ctx.ellipse(sx, y - r * 0.12, r * 0.26, r * 0.14, 0, 0, Math.PI * 2);
    ctx.fill();
    // Cloud wisps
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.ellipse(x + Math.sin(spinPhase * 6 + i) * r * 0.4, y + i * r * 0.32, r * 0.45, r * 0.08, 0.08, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (id === 'jupiter' || id === 'saturn') {
    const bandColors =
      id === 'jupiter'
        ? ['rgba(176,108,68,0.45)', 'rgba(244,225,198,0.35)', 'rgba(142,84,52,0.5)']
        : ['rgba(196,166,108,0.4)', 'rgba(245,232,188,0.32)'];
    for (let i = -4; i <= 4; i++) {
      ctx.fillStyle = bandColors[Math.abs(i) % bandColors.length];
      ctx.fillRect(x - r, y + i * r * 0.2 - r * 0.07, r * 2, r * 0.14);
    }
    if (id === 'jupiter') {
      ctx.fillStyle = 'rgba(194, 78, 52, 0.65)';
      ctx.beginPath();
      ctx.ellipse(x + Math.sin(spinPhase * 3) * r * 0.35, y + r * 0.22, r * 0.22, r * 0.11, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (id === 'mars') {
    // Polar ice cap + dark basaltic plains
    ctx.fillStyle = 'rgba(255, 250, 245, 0.65)';
    ctx.beginPath();
    ctx.ellipse(x, y - r * 0.9, r * 0.32, r * 0.12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(92, 30, 14, 0.38)';
    ctx.beginPath();
    ctx.ellipse(x + Math.sin(spinPhase * 4) * r * 0.25, y + r * 0.1, r * 0.45, r * 0.18, -0.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'venus') {
    ctx.fillStyle = 'rgba(255, 245, 214, 0.25)';
    for (let i = -3; i <= 3; i++) {
      ctx.beginPath();
      ctx.ellipse(x + Math.cos(spinPhase * 2 + i) * r * 0.2, y + i * r * 0.26, r * 0.85, r * 0.12, 0.15, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Real-time directional Sun day/night terminator shading across the sphere
  const shadowGrad = ctx.createRadialGradient(
    x + sunDirX * r * 0.62,
    y + sunDirY * r * 0.62,
    r * 0.08,
    x - sunDirX * r * 0.25,
    y - sunDirY * r * 0.25,
    r * 1.15,
  );
  shadowGrad.addColorStop(0, 'rgba(255, 255, 255, 0.18)');
  shadowGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.08)');
  shadowGrad.addColorStop(1, 'rgba(2, 4, 10, 0.88)');
  ctx.fillStyle = shadowGrad;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);

  ctx.restore();

  // Front half of Saturn's rings
  if (hasRings) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.34);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 2.25, r * 0.62, 0, 0, Math.PI);
    ctx.strokeStyle = 'rgba(235, 214, 165, 0.72)';
    ctx.lineWidth = r * 0.34;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.72, r * 0.47, 0, 0, Math.PI);
    ctx.strokeStyle = 'rgba(180, 148, 92, 0.6)';
    ctx.lineWidth = r * 0.16;
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

export default function SolarNeighborView({ onClose }: SolarNeighborViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('neighbors');
  const [zoom, setZoom] = useState(1.0);
  const [tilt, setTilt] = useState(0.52);
  const [yaw, setYaw] = useState(0.0);
  const [now, setNow] = useState(() => new Date());
  const [selectedId, setSelectedId] = useState<string>('earth');

  const hitTargetsRef = useRef<Array<{ id: string; x: number; y: number; r: number }>>([]);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origYaw: number; origTilt: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origYaw: 0,
    origTilt: 0.52,
  });

  // Live ticking UTC clock
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const solarState = useMemo(() => computeSolarSystemState(now), [now]);
  const selectedPlanet: ComputedPlanetState =
    solarState.planets.find((p) => p.planet.id === selectedId) ?? solarState.closestNeighbor;

  // Render 60fps real-time orbital & neighbor view
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Static deterministic starfield
    const stars = Array.from({ length: 240 }, (_, i) => ({
      x: ((i * 7919) % 1000) / 1000,
      y: ((i * 6271) % 1000) / 1000,
      size: i % 9 === 0 ? 1.8 : i % 3 === 0 ? 1.2 : 0.75,
      twinkle: i * 0.7,
    }));

    let rafId = 0;
    const startMs = performance.now();

    const draw = (frameNow: number) => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const W = rect.width;
      const H = rect.height;
      const cx = W / 2;
      const cy = H / 2;
      const elapsed = (frameNow - startMs) / 1000;

      // Deep space black background
      const bg = ctx.createRadialGradient(cx, cy, 40, cx, cy, Math.max(W, H) * 0.72);
      bg.addColorStop(0, '#070f22');
      bg.addColorStop(0.6, '#03060c');
      bg.addColorStop(1, '#010205');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // Twinkling stars
      for (const s of stars) {
        const alpha = 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(elapsed * 1.1 + s.twinkle));
        ctx.fillStyle = `rgba(219, 234, 254, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(s.x * W, s.y * H, s.size, 0, Math.PI * 2);
        ctx.fill();
      }

      const targets: Array<{ id: string; x: number; y: number; r: number }> = [];

      if (viewMode === 'neighbors') {
        // Side-by-side Earth + Moon + Venus + Mars close-up illuminated by real Sun vector
        const earthState = solarState.planets.find((p) => p.planet.id === 'earth')!;
        const venusState = solarState.planets.find((p) => p.planet.id === 'venus')!;
        const marsState = solarState.planets.find((p) => p.planet.id === 'mars')!;

        const scaleBase = Math.min(W, H) * 0.14 * zoom;
        const earthX = cx + Math.sin(yaw) * 20;
        const earthY = cy;
        const earthR = Math.max(26, Math.min(115, scaleBase * 0.78));

        // Real sunlight vector from Sun relative to Earth
        const sunAng = Math.atan2(-earthState.yAu, -earthState.xAu);
        const sunDirX = Math.cos(sunAng);
        const sunDirY = Math.sin(sunAng);

        // Orbit ellipse of the Moon around Earth
        const moonOrbitRx = earthR * 2.15;
        const moonOrbitRy = moonOrbitRx * (0.3 + tilt * 0.35);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        ctx.ellipse(earthX, earthY, moonOrbitRx, moonOrbitRy, -0.1, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Neighbor planets positioned left/right relative to Earth
        const venusOffsetX = -Math.min(W * 0.31, earthR * 3.85);
        const marsOffsetX = Math.min(W * 0.31, earthR * 3.85);
        const venusX = earthX + venusOffsetX;
        const venusY = earthY - 22 + Math.sin(elapsed * 0.3) * 4;
        const venusR = Math.max(18, earthR * 0.62);

        const marsX = earthX + marsOffsetX;
        const marsY = earthY + 18 + Math.cos(elapsed * 0.28) * 4;
        const marsR = Math.max(14, earthR * 0.44);

        // Subtle connecting distance arc lines
        ctx.strokeStyle = 'rgba(59, 130, 246, 0.25)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 6]);
        ctx.beginPath();
        ctx.moveTo(venusX + venusR, venusY);
        ctx.lineTo(earthX - earthR, earthY);
        ctx.moveTo(earthX + earthR, earthY);
        ctx.lineTo(marsX - marsR, marsY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Distance labels between planets
        ctx.font = '500 11px "JetBrains Mono", monospace';
        ctx.fillStyle = 'rgba(147, 197, 253, 0.85)';
        ctx.textAlign = 'center';
        ctx.fillText(
          `${venusState.distEarthMillionKm.toFixed(1)}M km`,
          (venusX + earthX) / 2,
          (venusY + earthY) / 2 - 12,
        );
        ctx.fillText(
          `${marsState.distEarthMillionKm.toFixed(1)}M km`,
          (earthX + marsX) / 2,
          (earthY + marsY) / 2 - 12,
        );

        // Draw Venus
        drawPlanetSphere(
          ctx,
          venusX,
          venusY,
          venusR,
          'venus',
          venusState.planet.color,
          venusState.planet.secondaryColor,
          venusState.planet.atmosphereColor,
          sunDirX,
          sunDirY,
          elapsed * 0.01,
        );
        targets.push({ id: 'venus', x: venusX, y: venusY, r: venusR + 12 });

        // Draw Earth (prominent center)
        drawPlanetSphere(
          ctx,
          earthX,
          earthY,
          earthR,
          'earth',
          earthState.planet.color,
          earthState.planet.secondaryColor,
          earthState.planet.atmosphereColor,
          sunDirX,
          sunDirY,
          (now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds()) / 86400,
        );
        targets.push({ id: 'earth', x: earthX, y: earthY, r: earthR + 12 });

        // Draw Moon orbiting Earth at real live lunar phase
        const mX = earthX + Math.cos(solarState.earthMoonAngleRad) * moonOrbitRx;
        const mY = earthY + Math.sin(solarState.earthMoonAngleRad) * moonOrbitRy;
        const mR = Math.max(5.5, earthR * 0.16);
        drawPlanetSphere(
          ctx,
          mX,
          mY,
          mR,
          'mercury',
          '#e2e8f0',
          '#64748b',
          'rgba(226, 232, 240, 0.25)',
          sunDirX,
          sunDirY,
          0,
        );
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '500 10px "Plus Jakarta Sans", sans-serif';
        ctx.fillText('Moon', mX, mY + mR + 13);

        // Draw Mars
        drawPlanetSphere(
          ctx,
          marsX,
          marsY,
          marsR,
          'mars',
          marsState.planet.color,
          marsState.planet.secondaryColor,
          marsState.planet.atmosphereColor,
          sunDirX,
          sunDirY,
          elapsed * 0.018,
        );
        targets.push({ id: 'mars', x: marsX, y: marsY, r: marsR + 12 });

        // Selection ring + labels
        const drawLabel = (id: string, name: string, px: number, py: number, pr: number) => {
          if (selectedId === id) {
            ctx.strokeStyle = 'rgba(59, 130, 246, 0.9)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(px, py, pr + 8, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.fillStyle = '#f8fafc';
          ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(name, px, py + pr + 24);
        };
        drawLabel('venus', 'Venus', venusX, venusY, venusR);
        drawLabel('earth', 'Earth (Live)', earthX, earthY, earthR);
        drawLabel('mars', 'Mars', marsX, marsY, marsR);
      } else {
        // Full real-time heliocentric Solar System orbital map (log-scaled radii for readability)
        const maxOrbitR = Math.min(W, H) * 0.44 * zoom;
        const sunR = Math.max(14, Math.min(34, maxOrbitR * 0.085));

        const auToScreenR = (au: number) => (Math.log10(au * 10 + 1) / Math.log10(105)) * maxOrbitR;

        // Glowing Sun
        const sunGlow = ctx.createRadialGradient(cx, cy, sunR * 0.3, cx, cy, sunR * 3.2);
        sunGlow.addColorStop(0, 'rgba(255, 250, 220, 1)');
        sunGlow.addColorStop(0.25, 'rgba(251, 191, 36, 0.85)');
        sunGlow.addColorStop(0.6, 'rgba(245, 158, 11, 0.18)');
        sunGlow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = sunGlow;
        ctx.beginPath();
        ctx.arc(cx, cy, sunR * 3.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(cx, cy, sunR, 0, Math.PI * 2);
        ctx.fill();

        // Orbit rings
        for (const ps of solarState.planets) {
          const rx = auToScreenR(ps.planet.semiMajorAu);
          const ry = rx * (0.28 + tilt * 0.65);
          ctx.strokeStyle =
            ps.planet.id === 'earth'
              ? 'rgba(59, 130, 246, 0.5)'
              : 'rgba(148, 163, 184, 0.22)';
          ctx.lineWidth = ps.planet.id === 'earth' ? 1.4 : 1;
          ctx.beginPath();
          ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Planets at exact live J2000 angles
        const sorted = [...solarState.planets].sort((a, b) => {
          const ya = Math.sin(a.angleRad + yaw);
          const yb = Math.sin(b.angleRad + yaw);
          return ya - yb;
        });

        for (const ps of sorted) {
          const rx = auToScreenR(ps.planet.semiMajorAu);
          const ry = rx * (0.28 + tilt * 0.65);
          const ang = ps.angleRad + yaw;
          const px = cx + Math.cos(ang) * rx;
          const py = cy + Math.sin(ang) * ry;
          const pr = Math.max(5, ps.planet.displayRadiusPx * (0.72 + zoom * 0.28));

          const sx = cx - px;
          const sy = cy - py;
          const len = Math.hypot(sx, sy) || 1;

          drawPlanetSphere(
            ctx,
            px,
            py,
            pr,
            ps.planet.id,
            ps.planet.color,
            ps.planet.secondaryColor,
            ps.planet.atmosphereColor,
            sx / len,
            sy / len,
            elapsed * 0.05,
            ps.planet.hasRings,
          );

          if (selectedId === ps.planet.id) {
            ctx.strokeStyle = '#3b82f6';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(px, py, pr + 6, 0, Math.PI * 2);
            ctx.stroke();
          }

          ctx.fillStyle = ps.planet.id === 'earth' ? '#93c5fd' : '#e2e8f0';
          ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(ps.planet.name, px, py + pr + 15);
          targets.push({ id: ps.planet.id, x: px, y: py, r: pr + 12 });
        }
      }

      hitTargetsRef.current = targets;
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [solarState, viewMode, zoom, tilt, yaw, selectedId, now]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const hit = hitTargetsRef.current.find((t) => Math.hypot(mx - t.x, my - t.y) <= t.r);
    if (hit) setSelectedId(hit.id);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#02040a] text-slate-100">
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-3 border-b border-white/10 bg-[#070a12]/90 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-3 min-w-0">
          <Globe className="h-4 w-4 shrink-0 text-purple-400" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-[family-name:var(--font-display)] text-sm font-bold tracking-[0.2em] text-white">OMNIVEX</span>
              <span className="text-xs text-slate-500">·</span>
              <span className="truncate text-xs text-violet-300">Live Planetary Neighborhood</span>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums text-slate-400">
              <Clock className="h-3 w-3 text-purple-400" />
              <span>{now.toISOString().replace('T', ' ').slice(0, 19)} UTC</span>
              <span>·</span>
              <span>Closest neighbor: {solarState.closestNeighbor.planet.name} ({solarState.closestNeighbor.distEarthMillionKm.toFixed(1)}M km)</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex rounded-xl border border-white/10 bg-white/5 p-0.5 text-xs">
            <button
              onClick={() => {
                setViewMode('neighbors');
                setZoom(1);
              }}
              className={`rounded-lg px-2.5 py-1.5 font-medium transition whitespace-nowrap ${
                viewMode === 'neighbors' ? 'bg-purple-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              Earth &amp; Neighbors
            </button>
            <button
              onClick={() => {
                setViewMode('system');
                setZoom(1);
              }}
              className={`rounded-lg px-2.5 py-1.5 font-medium transition whitespace-nowrap ${
                viewMode === 'system' ? 'bg-purple-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              Solar Orbits
            </button>
          </div>
          <button
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-purple-500 whitespace-nowrap"
          >
            <X className="h-3.5 w-3.5" />
            Earth View
          </button>
        </div>
      </header>

      {/* Interactive 3D Canvas */}
      <div
        className="relative flex-1 cursor-grab overflow-hidden active:cursor-grabbing"
        onWheel={(e) => {
          setZoom((z) => Math.max(0.55, Math.min(2.4, +(z - e.deltaY * 0.0012).toFixed(2))));
        }}
        onPointerDown={(e) => {
          dragRef.current = {
            active: true,
            startX: e.clientX,
            startY: e.clientY,
            origYaw: yaw,
            origTilt: tilt,
          };
        }}
        onPointerMove={(e) => {
          if (!dragRef.current.active) return;
          setYaw(dragRef.current.origYaw + (e.clientX - dragRef.current.startX) * 0.006);
          setTilt(Math.max(0.05, Math.min(1.0, dragRef.current.origTilt + (e.clientY - dragRef.current.startY) * 0.004)));
        }}
        onPointerUp={() => {
          dragRef.current.active = false;
        }}
        onPointerLeave={() => {
          dragRef.current.active = false;
        }}
      >
        <canvas ref={canvasRef} onClick={handleCanvasClick} className="h-full w-full block" />

        {/* Easy Zoom Controls (Right Edge) */}
        <div className="tn-glass absolute right-4 top-1/2 flex -translate-y-1/2 flex-col items-center gap-1.5 rounded-2xl p-1.5">
          <button
            onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.25).toFixed(2)))}
            aria-label="Zoom in planets"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-white hover:bg-white/10"
          >
            <Plus className="h-4 w-4" />
          </button>
          <span className="font-mono text-[10px] tabular-nums text-purple-300">
            {Math.round(zoom * 100)}%
          </span>
          <button
            onClick={() => setZoom((z) => Math.max(0.55, +(z - 0.25).toFixed(2)))}
            aria-label="Zoom out planets"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-white hover:bg-white/10"
          >
            <Minus className="h-4 w-4" />
          </button>
          <div className="h-px w-6 bg-white/10" />
          <button
            onClick={() => {
              setZoom(1);
              setYaw(0);
              setTilt(0.52);
            }}
            aria-label="Reset camera"
            className="flex h-8 w-9 items-center justify-center rounded-xl text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Planet Telemetry Card (Bottom Left) */}
        <div className="tn-glass-strong tn-reticle absolute bottom-4 left-4 right-4 max-w-sm rounded-xl p-4 shadow-2xl sm:right-auto">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] text-violet-300">Real-Time Ephemeris</div>
              <h3 className="font-[family-name:var(--font-display)] text-lg font-semibold tracking-wide text-white">{selectedPlanet.planet.name}</h3>
            </div>
            <div className="flex gap-1">
              {solarState.planets.slice(0, 6).map((p) => (
                <button
                  key={p.planet.id}
                  onClick={() => setSelectedId(p.planet.id)}
                  title={p.planet.name}
                  className={`h-3 w-3 rounded-full border transition ${
                    selectedId === p.planet.id ? 'scale-125 border-white' : 'border-transparent opacity-60 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: p.planet.color }}
                />
              ))}
            </div>
          </div>
          <p className="mt-1 text-xs text-slate-400">{selectedPlanet.planet.description}</p>
          <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/10 pt-2.5 text-xs">
            <div>
              <div className="text-[10px] text-slate-500">From Earth</div>
              <div className="font-mono tabular-nums text-white">
                {selectedPlanet.planet.id === 'earth'
                  ? '0 km'
                  : `${selectedPlanet.distEarthMillionKm.toFixed(1)}M km`}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">Orbital Speed</div>
              <div className="font-mono tabular-nums text-white">
                {selectedPlanet.orbitalSpeedKms.toFixed(1)} km/s
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">Light Time</div>
              <div className="font-mono tabular-nums text-white">
                {selectedPlanet.planet.id === 'earth'
                  ? '0 min'
                  : `${selectedPlanet.lightTimeMinutes.toFixed(1)} min`}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
