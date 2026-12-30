import { useEffect, useState } from 'react';
import {
  BookmarkPlus,
  Building2,
  Camera,
  Check,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  Copy,
  Droplets,
  Link2,
  Moon,
  Navigation,
  Ruler,
  Sun,
  Sunrise,
  Sunset,
  Wind,
  X,
} from 'lucide-react';
import type { BuildingSelection, LocationWeather, SearchResult } from '../types/geo.ts';
import { formatCoordDecimal, formatCoordDms } from '../utils/geoMath.ts';

interface PlaceInspectorProps {
  place: SearchResult;
  building: BuildingSelection | null;
  elevationM: number | null;
  elevationLoading: boolean;
  weather: LocationWeather | null;
  weatherLoading: boolean;
  isSignedIn: boolean;
  onDirectionsTo: () => void;
  onOpenStreetView: () => void;
  onStartMeasureHere: () => void;
  onCopyShareLink: () => void;
  onSaveMarker: (title: string, category: string, color: string) => Promise<void>;
  onClose: () => void;
}

const MARKER_COLORS = ['#a855f7', '#10b981', '#f59e0b', '#ef4444', '#a78bfa'];

function WeatherIcon({ code, isDay }: { code: number | null; isDay: boolean }) {
  if (code === null || code === 0 || code === 1) {
    return isDay ? (
      <Sun className="h-4 w-4 shrink-0 text-amber-400" />
    ) : (
      <Moon className="h-4 w-4 shrink-0 text-purple-300" />
    );
  }
  if (code === 2 || code === 3) return <Cloud className="h-4 w-4 shrink-0 text-slate-300" />;
  if (code === 45 || code === 48) return <CloudFog className="h-4 w-4 shrink-0 text-slate-400" />;
  if (code >= 51 && code <= 57) return <CloudDrizzle className="h-4 w-4 shrink-0 text-purple-300" />;
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) {
    return <CloudRain className="h-4 w-4 shrink-0 text-purple-400" />;
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return <CloudSnow className="h-4 w-4 shrink-0 text-fuchsia-200" />;
  }
  if (code >= 95) return <CloudLightning className="h-4 w-4 shrink-0 text-amber-300" />;
  return <Cloud className="h-4 w-4 shrink-0 text-slate-300" />;
}

export default function PlaceInspector({
  place,
  building,
  elevationM,
  elevationLoading,
  weather,
  weatherLoading,
  isSignedIn,
  onDirectionsTo,
  onOpenStreetView,
  onStartMeasureHere,
  onCopyShareLink,
  onSaveMarker,
  onClose,
}: PlaceInspectorProps) {
  const [saving, setSaving] = useState(false);
  const [showSaveForm, setShowSaveForm] = useState(false);
  const [title, setTitle] = useState(building?.name || place.name);
  const [category, setCategory] = useState(place.category || 'landmark');
  const [color, setColor] = useState(MARKER_COLORS[0]);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [useFahrenheit, setUseFahrenheit] = useState(false);
  const [copiedCoords, setCopiedCoords] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    setTitle(building?.name || place.name);
    setCategory(place.category || 'landmark');
    setShowSaveForm(false);
    setSaveFeedback(null);
    setCopiedCoords(false);
    setCopiedLink(false);
  }, [place.id, place.name, place.category, building?.id, building?.name]);

  const handleCopyCoords = () => {
    const text = `${place.lat.toFixed(6)}, ${place.lng.toFixed(6)}`;
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedCoords(true);
      setTimeout(() => setCopiedCoords(false), 1800);
    }).catch(() => {});
  };

  const handleShareClick = () => {
    onCopyShareLink();
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveFeedback(null);
    try {
      await onSaveMarker(title.trim() || place.name, category, color);
      setSaveFeedback('Saved to your map.');
      setShowSaveForm(false);
    } catch {
      setSaveFeedback('Could not save marker. Please sign in and retry.');
    } finally {
      setSaving(false);
    }
  };

  const formatTemp = (c: number | null) => {
    if (c === null) return '—';
    return useFahrenheit ? `${Math.round((c * 9) / 5 + 32)}°F` : `${Math.round(c)}°C`;
  };

  return (
    <div className="tn-glass-strong tn-reticle w-full max-w-sm rounded-xl p-4 shadow-2xl">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            {building && <Building2 className="h-3.5 w-3.5 shrink-0 text-violet-400" />}
            <span className="capitalize truncate">
              {building ? building.buildingType || 'Building' : place.type || place.category}
            </span>
            {place.country && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{place.country}</span>
              </>
            )}
          </div>
          <h3 className="mt-0.5 truncate font-[family-name:var(--font-display)] text-base font-semibold tracking-wide text-white">
            {building?.name || place.name}
          </h3>
          <p className="mt-0.5 line-clamp-2 text-xs text-slate-400">
            {place.displayName}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            onClick={handleCopyCoords}
            title="Copy coordinates"
            aria-label="Copy coordinates"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-purple-300"
          >
            {copiedCoords ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
          <button
            onClick={handleShareClick}
            title="Copy shareable link to this location"
            aria-label="Copy share link"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-purple-300"
          >
            {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Link2 className="h-3.5 w-3.5" />}
          </button>
          <button
            onClick={onClose}
            aria-label="Close inspector"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Quantitative Coordinates & Elevation */}
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-white/10 pt-2.5 text-xs">
        <div>
          <div className="text-[11px] text-slate-500">Coordinates</div>
          <div className="mt-0.5 font-mono tabular-nums text-slate-200">
            {formatCoordDecimal(place.lat, place.lng)}
          </div>
          <div className="font-mono text-[10px] tabular-nums text-slate-500">
            {formatCoordDms(place.lat, place.lng)}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate-500">Elevation</div>
          <div className="mt-0.5 font-mono tabular-nums text-slate-200">
            {elevationLoading
              ? 'Loading…'
              : elevationM !== null
                ? `${Math.round(elevationM)} m`
                : '—'}
          </div>
          {building && (
            <div className="font-mono text-[10px] tabular-nums text-purple-300">
              {building.heightM ? `H: ${Math.round(building.heightM)} m` : 'Height untagged'}
              {building.levels ? ` · ${building.levels} lvls` : ''}
            </div>
          )}
        </div>
      </div>

      {/* Live Local Weather Strip (Open-Meteo) */}
      <div className="mt-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
        {weatherLoading ? (
          <div className="text-[11px] text-slate-400">Loading live local weather…</div>
        ) : weather ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <WeatherIcon code={weather.weatherCode} isDay={weather.isDay} />
                <button
                  type="button"
                  onClick={() => setUseFahrenheit((f) => !f)}
                  title="Switch between °C and °F"
                  className="font-mono text-sm font-semibold tabular-nums text-white hover:text-purple-300"
                >
                  {formatTemp(weather.temperatureC)}
                </button>
                <span className="truncate text-xs text-slate-300">{weather.conditionLabel}</span>
              </div>
              {weather.localTime && (
                <span className="shrink-0 font-mono text-[10px] tabular-nums text-purple-300">
                  Local {weather.localTime}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400">
              {weather.humidityPct !== null && (
                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                  <Droplets className="h-3 w-3 text-purple-400" />
                  {Math.round(weather.humidityPct)}%
                </span>
              )}
              {weather.windSpeedKmh !== null && (
                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                  <Wind className="h-3 w-3 text-slate-400" />
                  {Math.round(weather.windSpeedKmh)} km/h
                </span>
              )}
              {weather.sunrise && (
                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                  <Sunrise className="h-3 w-3 text-amber-400" />
                  {weather.sunrise}
                </span>
              )}
              {weather.sunset && (
                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                  <Sunset className="h-3 w-3 text-orange-400" />
                  {weather.sunset}
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="text-[11px] text-slate-500">Live weather unavailable for this point.</div>
        )}
      </div>

      {/* Primary Action Controls */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          onClick={onDirectionsTo}
          className="flex items-center justify-center gap-1.5 rounded-lg bg-purple-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-purple-500 whitespace-nowrap"
        >
          <Navigation className="h-3.5 w-3.5" />
          Directions
        </button>
        <button
          onClick={onOpenStreetView}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-white transition hover:bg-white/15 whitespace-nowrap"
        >
          <Camera className="h-3.5 w-3.5" />
          Street View
        </button>
        <button
          onClick={onStartMeasureHere}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10 whitespace-nowrap"
        >
          <Ruler className="h-3.5 w-3.5" />
          Measure
        </button>
        <button
          onClick={() => {
            setTitle(building?.name || place.name);
            setShowSaveForm((s) => !s);
          }}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10 whitespace-nowrap"
        >
          <BookmarkPlus className="h-3.5 w-3.5" />
          Save Pin
        </button>
      </div>

      {/* Inline Save Marker Form */}
      {showSaveForm && (
        <form onSubmit={handleSave} className="mt-3 space-y-2.5 border-t border-white/10 pt-3">
          {!isSignedIn && (
            <p className="text-[11px] text-amber-300">
              Sign in with Google to save custom markers to your account.
            </p>
          )}
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Marker name"
            required
            className="w-full rounded-lg border border-white/15 bg-slate-900 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-purple-500 focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 focus:border-purple-500 focus:outline-none"
            >
              <option value="landmark">Landmark</option>
              <option value="work">Work / Office</option>
              <option value="home">Home</option>
              <option value="restaurant">Restaurant</option>
              <option value="hospital">Hospital</option>
              <option value="custom">Custom</option>
            </select>
            <div className="flex items-center gap-1.5">
              {MARKER_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setColor(hex)}
                  aria-label={`Select color ${hex}`}
                  style={{ backgroundColor: hex }}
                  className={`h-5 w-5 rounded-full border transition ${
                    color === hex ? 'scale-110 border-white' : 'border-transparent opacity-70'
                  }`}
                />
              ))}
            </div>
          </div>
          <button
            type="submit"
            disabled={saving || !isSignedIn}
            className="w-full rounded-lg bg-purple-600 py-1.5 text-xs font-semibold text-white transition hover:bg-purple-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Confirm Save'}
          </button>
        </form>
      )}

      {saveFeedback && (
        <p className="mt-2 text-xs text-purple-300">{saveFeedback}</p>
      )}
    </div>
  );
}
