import { X } from 'lucide-react';
import { MAP_ATTRIBUTION_INFO } from '../utils/geoMath.ts';
import type { ProviderStatus } from '../types/geo.ts';

interface AttributionModalProps {
  providerStatus: ProviderStatus;
  onClose: () => void;
}

export default function AttributionModal({ providerStatus, onClose }: AttributionModalProps) {
  const entries = Object.values(MAP_ATTRIBUTION_INFO);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="tn-glass-strong max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl p-6 tn-scroll">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-white">
              Imagery & Data Providers
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              OMNIVEX uses real, attributed geospatial services. Imagery dates and street-level coverage vary by location.
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close provider details"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 divide-y divide-white/10">
          {entries.map((entry) => (
            <div key={entry.name} className="py-3.5 first:pt-0">
              <div className="text-sm font-medium text-white">{entry.name}</div>
              <div className="mt-1 text-xs text-slate-300">
                <span className="text-slate-500">Coverage:</span> {entry.coverage}
              </div>
              <div className="mt-0.5 text-xs text-slate-300">
                <span className="text-slate-500">Freshness:</span> {entry.freshness}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">{entry.note}</div>
            </div>
          ))}
        </div>

        <div className="mt-4 border-t border-white/10 pt-4 text-xs text-slate-400 space-y-1.5">
          <div>
            <span className="text-slate-200 font-medium">Google Maps Platform:</span>{' '}
            Use of Google 3D Maps and satellite imagery is subject to the{' '}
            <a
              href="https://cloud.google.com/maps-platform/terms?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
              target="_blank"
              rel="noopener noreferrer"
              className="text-purple-400 underline hover:text-purple-300"
            >
              Google Maps Platform Terms of Service
            </a>
            .
          </div>
          <div>
            <span className="text-slate-200 font-medium">Mapillary 360° Street Sequences:</span>{' '}
            {providerStatus.mapillaryConfigured
              ? 'Active (API token configured).'
              : 'Optional token not set — using Wikimedia Commons geosearch photography instead.'}
          </div>
          <div>
            <span className="text-slate-200 font-medium">Live Road Traffic Tiles:</span>{' '}
            {providerStatus.trafficConfigured
              ? 'Active (external tile URL configured).'
              : 'Not configured — free-flow OSRM route durations are shown without simulated traffic colors.'}
          </div>
        </div>
      </div>
    </div>
  );
}
