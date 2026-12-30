import {
  Camera,
  Globe,
  Info,
  Maximize2,
  Minimize2,
  Navigation,
  Orbit,
  Play,
  Ruler,
  ShieldCheck,
  Smartphone,
  Square,
} from 'lucide-react';
import type { LayerState } from '../types/geo.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface SettingsPanelProps {
  layers: LayerState;
  isFullscreen: boolean;
  measureActive: boolean;
  isOrbiting: boolean;
  useGoogleEngine: boolean;
  beaconLive: boolean;
  onChangeLayers: (patch: Partial<LayerState>) => void;
  onToggleFullscreen: () => void;
  onOpenDirections: () => void;
  onToggleMeasure: () => void;
  onOpenStreetView: () => void;
  onResetOrbit: () => void;
  onToggleOrbit: () => void;
  onOpenSpaceTrack: () => void;
  onOpenSolarView: () => void;
  onOpenSecurityCenter: () => void;
  onOpenAttribution: () => void;
}

function SettingToggle({
  label,
  description,
  checked,
  disabled,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      className="flex min-h-[52px] w-full items-center justify-between gap-3 py-2 text-left transition disabled:opacity-45"
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-slate-100">{label}</div>
        <div className="text-xs text-slate-400">{description}</div>
      </div>
      <span
        className={`relative h-6 w-11 shrink-0 rounded-full border transition ${
          checked ? 'border-purple-500 bg-purple-600' : 'border-white/15 bg-slate-800'
        }`}
      >
        <span
          className={`absolute top-[3px] left-0 h-4 w-4 rounded-full bg-white transition-transform ${
            checked ? 'translate-x-[22px]' : 'translate-x-[3px]'
          }`}
        />
      </span>
    </button>
  );
}

export default function SettingsPanel({
  layers,
  isFullscreen,
  measureActive,
  isOrbiting,
  useGoogleEngine,
  beaconLive,
  onChangeLayers,
  onToggleFullscreen,
  onOpenDirections,
  onToggleMeasure,
  onOpenStreetView,
  onResetOrbit,
  onToggleOrbit,
  onOpenSpaceTrack,
  onOpenSolarView,
  onOpenSecurityCenter,
  onOpenAttribution,
}: SettingsPanelProps) {
  const isSatView = layers.baseStyle === 'satellite' || layers.baseStyle === 'hybrid';

  return (
    <div className="space-y-5">
      {/* Quick View & Tools Grid */}
      <div className="space-y-2">
        <div className="text-xs font-medium text-slate-400">Exploration Tools</div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onOpenDirections}
            className="flex min-h-[48px] items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-left text-xs font-medium text-slate-100 transition hover:border-purple-500/50 hover:bg-purple-500/10"
          >
            <Navigation className="h-4 w-4 shrink-0 text-purple-400" />
            <span className="truncate">Directions</span>
          </button>
          <button
            type="button"
            onClick={onToggleMeasure}
            className={`flex min-h-[48px] items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition ${
              measureActive
                ? 'border-amber-400/70 bg-amber-500/15 text-amber-200'
                : 'border-white/10 bg-white/[0.04] text-slate-100 hover:border-purple-500/50 hover:bg-purple-500/10'
            }`}
          >
            <Ruler className={`h-4 w-4 shrink-0 ${measureActive ? 'text-amber-300' : 'text-purple-400'}`} />
            <span className="truncate">{measureActive ? 'Stop Measure' : 'Measure'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenStreetView}
            className="flex min-h-[48px] items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-left text-xs font-medium text-slate-100 transition hover:border-purple-500/50 hover:bg-purple-500/10"
          >
            <Camera className="h-4 w-4 shrink-0 text-purple-400" />
            <span className="truncate">Street View</span>
          </button>
          <button
            type="button"
            onClick={onResetOrbit}
            className="flex min-h-[48px] items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-left text-xs font-medium text-slate-100 transition hover:border-purple-500/50 hover:bg-purple-500/10"
          >
            <Globe className="h-4 w-4 shrink-0 text-purple-400" />
            <span className="truncate">Planet View</span>
          </button>
          <button
            type="button"
            onClick={onOpenSpaceTrack}
            className={`flex min-h-[48px] items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition ${
              beaconLive
                ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-100'
                : 'border-white/10 bg-white/[0.04] text-slate-100 hover:border-purple-500/50 hover:bg-purple-500/10'
            }`}
          >
            <Smartphone className={`h-4 w-4 shrink-0 ${beaconLive ? 'text-emerald-300' : 'text-purple-400'}`} />
            <span className="truncate">{beaconLive ? 'Device Live' : 'Track Device'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenSolarView}
            className="flex min-h-[48px] items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-left text-xs font-medium text-slate-100 transition hover:border-purple-500/50 hover:bg-purple-500/10"
          >
            <Orbit className="h-4 w-4 shrink-0 text-purple-400" />
            <span className="truncate">Planets</span>
          </button>
        </div>

        {useGoogleEngine && layers.is3DGlobe && (
          <button
            type="button"
            onClick={onToggleOrbit}
            className={`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition ${
              isOrbiting
                ? 'border-purple-400/60 bg-purple-600/25 text-purple-100'
                : 'border-white/10 bg-white/[0.04] text-slate-200 hover:bg-white/10'
            }`}
          >
            {isOrbiting ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop 3D Aerial Orbit
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current text-purple-400" />
                Start 3D Aerial Orbit
              </>
            )}
          </button>
        )}
      </div>

      {/* Display Preferences */}
      <div className="divide-y divide-white/10 border-t border-white/10 pt-3">
        <SettingToggle
          label="3D Globe View"
          description="Switch between spherical Earth and flat 2D map"
          checked={layers.is3DGlobe}
          onToggle={() =>
            onChangeLayers({
              is3DGlobe: !layers.is3DGlobe,
              autoRotate: !layers.is3DGlobe ? layers.autoRotate : false,
            })
          }
        />
        <SettingToggle
          label="Satellite Imagery"
          description="Toggle between aerial imagery and street map"
          checked={isSatView}
          onToggle={() =>
            onChangeLayers({ baseStyle: isSatView ? 'standard' : 'hybrid' })
          }
        />
        <SettingToggle
          label="Auto-Rotate Earth"
          description="Gentle orbital spin when zoomed out"
          checked={layers.autoRotate}
          disabled={!layers.is3DGlobe}
          onToggle={() => onChangeLayers({ autoRotate: !layers.autoRotate })}
        />
        <SettingToggle
          label="Low-Bandwidth Mode"
          description="Reduce 3D detail for faster mobile loading"
          checked={layers.lowBandwidth}
          onToggle={() => onChangeLayers({ lowBandwidth: !layers.lowBandwidth })}
        />
      </div>

      {/* App Actions & Credits */}
      <div className="space-y-2 border-t border-white/10 pt-3">
        <div className="flex flex-col gap-2">
          <PWAInstallButton />
          <button
            type="button"
            onClick={onToggleFullscreen}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10 hover:text-white"
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="h-4 w-4 text-purple-400" />
                Exit Fullscreen
              </>
            ) : (
              <>
                <Maximize2 className="h-4 w-4 text-purple-400" />
                Fullscreen Mode
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onOpenSecurityCenter}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-purple-400/35 bg-purple-600/15 px-4 py-2 text-xs font-semibold text-purple-100 transition hover:bg-purple-600/25"
          >
            <ShieldCheck className="h-4 w-4 text-purple-300" />
            Security Center
          </button>
          <button
            type="button"
            onClick={onOpenAttribution}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10 hover:text-white"
          >
            <Info className="h-4 w-4 text-purple-400" />
            Imagery Sources &amp; Credits
          </button>
        </div>
        <p className="pt-1 text-center text-[11px] text-slate-500">
          OMNIVEX · Interactive 3D Earth
        </p>
      </div>
    </div>
  );
}
