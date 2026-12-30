import { CloudRain, Info, Moon, Pause, Play, Sun } from 'lucide-react';
import type { LayerState, MapBaseStyle, ProviderStatus, RadarFrame } from '../types/geo.ts';

interface LayersPanelProps {
  layers: LayerState;
  providerStatus: ProviderStatus;
  googleMapsConfigured: boolean;
  radarFrames: RadarFrame[];
  radarFrameIndex: number;
  radarPlaying: boolean;
  radarLoading: boolean;
  onRadarFrameChange: (idx: number) => void;
  onToggleRadarPlay: () => void;
  onChange: (patch: Partial<LayerState>) => void;
  onOpenAttribution: () => void;
}

function getBaseStyles(usingGoogle: boolean): Array<{ id: MapBaseStyle; name: string; desc: string }> {
  return [
    { id: 'satellite', name: 'Satellite', desc: usingGoogle ? 'Google aerial imagery' : 'Esri global imagery' },
    { id: 'hybrid', name: 'Hybrid', desc: usingGoogle ? 'Google 3D + labels' : 'Satellite + roads & labels' },
    { id: 'standard', name: 'Standard', desc: usingGoogle ? 'Google roadmap' : 'Streets, buildings & POIs' },
    { id: 'terrain', name: 'Terrain', desc: usingGoogle ? 'Topographic relief' : 'Topographic elevation relief' },
    { id: 'dark', name: 'Dark', desc: 'Orbital night canvas' },
  ];
}

function ToggleRow({
  label,
  description,
  checked,
  onToggle,
  disabled,
}: {
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      className="flex w-full items-center justify-between gap-3 py-2 text-left transition disabled:opacity-45"
    >
      <div className="min-w-0">
        <div className="text-xs font-medium text-slate-100">{label}</div>
        <div className="text-[11px] text-slate-400">{description}</div>
      </div>
      <span
        className={`relative h-5 w-9 shrink-0 rounded-full border transition ${
          checked
            ? 'border-purple-500 bg-purple-600'
            : 'border-white/15 bg-slate-800'
        }`}
      >
        <span
          className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0.5'
          }`}
        />
      </span>
    </button>
  );
}

export default function LayersPanel({
  layers,
  providerStatus,
  googleMapsConfigured,
  radarFrames,
  radarFrameIndex,
  radarPlaying,
  radarLoading,
  onRadarFrameChange,
  onToggleRadarPlay,
  onChange,
  onOpenAttribution,
}: LayersPanelProps) {
  const effectiveHour = layers.dayNightHourUtc ?? new Date().getUTCHours() + new Date().getUTCMinutes() / 60;
  const usingGoogle = googleMapsConfigured && layers.mapEngine === 'google' && layers.baseStyle !== 'dark';
  const baseStyles = getBaseStyles(usingGoogle);
  const activeRadarFrame = radarFrames[radarFrameIndex] ?? null;
  const radarIn3DGoogle = usingGoogle && layers.is3DGlobe;

  return (
    <div className="space-y-4">
      {/* Map Engine Switcher (when Google Maps Platform is enabled) */}
      {googleMapsConfigured && (
        <div>
          <div className="mb-2 text-xs font-medium text-slate-300">Imagery Engine</div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => onChange({ mapEngine: 'google', baseStyle: layers.baseStyle === 'dark' ? 'hybrid' : layers.baseStyle })}
              className={`rounded-xl border px-3 py-2 text-left transition ${
                layers.mapEngine === 'google' && layers.baseStyle !== 'dark'
                  ? 'border-purple-500 bg-purple-600/15'
                  : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.07]'
              }`}
            >
              <div className={`text-xs font-semibold ${layers.mapEngine === 'google' && layers.baseStyle !== 'dark' ? 'text-purple-300' : 'text-white'}`}>
                Google 3D
              </div>
              <div className="text-[10px] text-slate-400">Photorealistic satellite</div>
            </button>
            <button
              onClick={() => onChange({ mapEngine: 'open' })}
              className={`rounded-xl border px-3 py-2 text-left transition ${
                layers.mapEngine === 'open' || layers.baseStyle === 'dark'
                  ? 'border-purple-500 bg-purple-600/15'
                  : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.07]'
              }`}
            >
              <div className={`text-xs font-semibold ${layers.mapEngine === 'open' || layers.baseStyle === 'dark' ? 'text-purple-300' : 'text-white'}`}>
                Open Globe
              </div>
              <div className="text-[10px] text-slate-400">Solar terminator &amp; DEM</div>
            </button>
          </div>
        </div>
      )}

      {/* Base Map Style Grid */}
      <div>
        <div className="mb-2 text-xs font-medium text-slate-300">Map Style</div>
        <div className="grid grid-cols-2 gap-1.5">
          {baseStyles.map((style) => {
            const active = layers.baseStyle === style.id;
            return (
              <button
                key={style.id}
                onClick={() => onChange({ baseStyle: style.id })}
                className={`rounded-xl border px-3 py-2 text-left transition ${
                  active
                    ? 'border-purple-500 bg-purple-600/15'
                    : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.07]'
                }`}
              >
                <div className={`text-xs font-semibold ${active ? 'text-purple-300' : 'text-white'}`}>
                  {style.name}
                </div>
                <div className="text-[10px] text-slate-400">{style.desc}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3D & Terrain Controls */}
      <div className="divide-y divide-white/10 border-t border-white/10 pt-2">
        <ToggleRow
          label="3D Globe Projection"
          description="Spherical Earth view from orbit to street"
          checked={layers.is3DGlobe}
          onToggle={() => onChange({ is3DGlobe: !layers.is3DGlobe })}
        />
        <ToggleRow
          label="Rotate Earth in Orbit"
          description="Gentle spin when zoomed out to space"
          checked={layers.autoRotate}
          disabled={!layers.is3DGlobe}
          onToggle={() => onChange({ autoRotate: !layers.autoRotate })}
        />
        <ToggleRow
          label="3D Terrain & Elevation"
          description="Real AWS Terrarium DEM elevation mesh"
          checked={layers.showTerrain}
          disabled={layers.lowBandwidth}
          onToggle={() => onChange({ showTerrain: !layers.showTerrain })}
        />
        {layers.showTerrain && !layers.lowBandwidth && (
          <div className="py-2.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Vertical Exaggeration</span>
              <span className="font-mono tabular-nums text-purple-300">
                {layers.terrainExaggeration.toFixed(1)}×
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={2.6}
              step={0.1}
              value={layers.terrainExaggeration}
              onChange={(e) => onChange({ terrainExaggeration: Number(e.target.value) })}
              className="tn-slider mt-2 w-full"
            />
          </div>
        )}
        <ToggleRow
          label="3D Buildings"
          description="Extruded building heights at city zoom (≥ 13)"
          checked={layers.showBuildings3D}
          disabled={layers.lowBandwidth}
          onToggle={() => onChange({ showBuildings3D: !layers.showBuildings3D })}
        />
      </div>

      {/* Day & Night Lighting */}
      <div className="divide-y divide-white/10 border-t border-white/10 pt-2">
        <ToggleRow
          label="Day & Night Lighting"
          description="Live solar terminator and directional shading"
          checked={layers.showDayNight}
          onToggle={() => onChange({ showDayNight: !layers.showDayNight })}
        />
        {layers.showDayNight && (
          <div className="py-2.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-1">
                {effectiveHour >= 6 && effectiveHour <= 18 ? (
                  <Sun className="h-3 w-3 text-amber-400" />
                ) : (
                  <Moon className="h-3 w-3 text-indigo-300" />
                )}
                Solar Time (UTC)
              </span>
              <div className="flex items-center gap-2">
                <span className="font-mono tabular-nums text-purple-300">
                  {String(Math.floor(effectiveHour)).padStart(2, '0')}:
                  {String(Math.round((effectiveHour % 1) * 60) % 60).padStart(2, '0')}
                </span>
                {layers.dayNightHourUtc !== null && (
                  <button
                    onClick={() => onChange({ dayNightHourUtc: null })}
                    className="text-[10px] text-purple-400 underline"
                  >
                    Live
                  </button>
                )}
              </div>
            </div>
            <input
              type="range"
              min={0}
              max={23.9}
              step={0.1}
              value={effectiveHour}
              onChange={(e) => onChange({ dayNightHourUtc: Number(e.target.value), showDayNight: true })}
              className="tn-slider mt-2 w-full"
              aria-label="Solar time UTC"
            />
          </div>
        )}

        {/* Live Weather Radar Overlay (RainViewer — free public feed) */}
        <ToggleRow
          label="Live Weather Radar"
          description="Animated global precipitation & storm cells"
          checked={layers.showRadar}
          onToggle={() => onChange({ showRadar: !layers.showRadar })}
        />
        {layers.showRadar && (
          <div className="space-y-2.5 py-2.5">
            {radarIn3DGoogle && (
              <div className="rounded-lg border border-purple-500/30 bg-purple-500/10 p-2 text-[11px] text-purple-200">
                <p>Radar tiles render on 2D Satellite &amp; Open Globe views.</p>
                <button
                  type="button"
                  onClick={() => onChange({ is3DGlobe: false })}
                  className="mt-1.5 rounded-md bg-purple-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-purple-500"
                >
                  Switch to 2D Radar View
                </button>
              </div>
            )}
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-1.5 text-fuchsia-300">
                <CloudRain className="h-3.5 w-3.5" />
                {radarLoading
                  ? 'Loading radar…'
                  : activeRadarFrame
                    ? `${new Date(activeRadarFrame.time * 1000).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}${activeRadarFrame.isNowcast ? ' · Forecast' : ' · Live'}`
                    : 'No radar frames'}
              </span>
              {radarFrames.length > 1 && (
                <button
                  type="button"
                  onClick={onToggleRadarPlay}
                  className="inline-flex items-center gap-1 rounded-md border border-purple-500/40 bg-purple-500/15 px-2 py-0.5 text-[10px] font-medium text-purple-200 hover:bg-purple-500/25"
                >
                  {radarPlaying ? (
                    <>
                      <Pause className="h-2.5 w-2.5" /> Pause
                    </>
                  ) : (
                    <>
                      <Play className="h-2.5 w-2.5" /> Play
                    </>
                  )}
                </button>
              )}
            </div>
            {radarFrames.length > 1 && (
              <input
                type="range"
                min={0}
                max={radarFrames.length - 1}
                step={1}
                value={radarFrameIndex}
                onChange={(e) => onRadarFrameChange(Number(e.target.value))}
                className="tn-slider w-full"
                aria-label="Radar time frame"
              />
            )}
            <div>
              <div className="flex items-center justify-between text-[10px] text-slate-400">
                <span>Radar Opacity</span>
                <span className="font-mono tabular-nums text-purple-300">
                  {Math.round(layers.radarOpacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.2}
                max={0.95}
                step={0.05}
                value={layers.radarOpacity}
                onChange={(e) => onChange({ radarOpacity: Number(e.target.value) })}
                className="tn-slider mt-1 w-full"
                aria-label="Radar opacity"
              />
            </div>
          </div>
        )}
      </div>

      {/* Map Features & Data Overlays */}
      <div className="divide-y divide-white/10 border-t border-white/10 pt-2">
        <ToggleRow
          label="Country & State Boundaries"
          description="International and regional borders"
          checked={layers.showBoundaries}
          onToggle={() => onChange({ showBoundaries: !layers.showBoundaries })}
        />
        <ToggleRow
          label="Geographic Labels"
          description="Countries, cities, neighborhoods & roads"
          checked={layers.showLabels}
          onToggle={() => onChange({ showLabels: !layers.showLabels })}
        />
        <ToggleRow
          label="Custom Saved Markers"
          description="Your personal saved pins from database"
          checked={layers.showCustomMarkers}
          onToggle={() => onChange({ showCustomMarkers: !layers.showCustomMarkers })}
        />
        <ToggleRow
          label="Location History Trail"
          description="Recorded GPS breadcrumbs (with consent)"
          checked={layers.showLocationHistory}
          onToggle={() => onChange({ showLocationHistory: !layers.showLocationHistory })}
        />
        <ToggleRow
          label="Shared User Locations"
          description="Friends who authorized live sharing"
          checked={layers.showSharedUsers}
          onToggle={() => onChange({ showSharedUsers: !layers.showSharedUsers })}
        />
        <ToggleRow
          label="Live Traffic Flow"
          description={
            providerStatus.trafficConfigured
              ? 'External traffic tile layer active'
              : 'Requires external traffic tile provider URL'
          }
          checked={layers.showTraffic}
          disabled={!providerStatus.trafficConfigured}
          onToggle={() => onChange({ showTraffic: !layers.showTraffic })}
        />
        <ToggleRow
          label="Low-Bandwidth Mode"
          description="Disables 3D terrain & extrusions for faster loading"
          checked={layers.lowBandwidth}
          onToggle={() => onChange({ lowBandwidth: !layers.lowBandwidth })}
        />
      </div>

      {/* Attribution Link */}
      <button
        onClick={onOpenAttribution}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] py-2 text-xs text-slate-300 transition hover:bg-white/10 hover:text-white"
      >
        <Info className="h-3.5 w-3.5 text-purple-400" />
        Imagery Sources & Availability Dates
      </button>
    </div>
  );
}
