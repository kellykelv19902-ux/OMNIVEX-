import { Compass, Loader2, MapPin, Navigation, Search, X } from 'lucide-react';
import type { PresetPlace, SearchResult } from '../types/geo.ts';
import { PRESET_PLACES } from '../utils/geoMath.ts';

interface SearchPanelProps {
  query: string;
  onQueryChange: (q: string) => void;
  searching: boolean;
  searchError: string | null;
  results: SearchResult[];
  activeCategory: string | null;
  nearbyLoading: boolean;
  onSelectResult: (item: SearchResult) => void;
  onCategoryClick: (category: string) => void;
  onClearCategory: () => void;
  onPresetClick: (preset: PresetPlace) => void;
  onRouteTo: (item: SearchResult) => void;
}

const DISCOVERY_CATEGORIES = [
  { id: 'restaurants', label: 'Restaurants' },
  { id: 'hospitals', label: 'Hospitals' },
  { id: 'schools', label: 'Schools' },
  { id: 'airports', label: 'Airports' },
  { id: 'landmarks', label: 'Landmarks' },
  { id: 'hotels', label: 'Hotels' },
];

export default function SearchPanel({
  query,
  onQueryChange,
  searching,
  searchError,
  results,
  activeCategory,
  nearbyLoading,
  onSelectResult,
  onCategoryClick,
  onClearCategory,
  onPresetClick,
  onRouteTo,
}: SearchPanelProps) {
  return (
    <div className="space-y-4">
      {/* Search Input */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Search cities, streets, airports, or lat, lng…"
          className="w-full rounded-xl border border-white/15 bg-slate-900/90 py-2.5 pl-9 pr-9 text-sm text-white placeholder-slate-400 focus:border-purple-500 focus:outline-none"
        />
        {query && (
          <button
            onClick={() => onQueryChange('')}
            aria-label="Clear search"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Category Filter Buttons */}
      <div>
        <div className="mb-1.5 flex items-center justify-between text-xs text-slate-400">
          <span>Discover in current view</span>
          {activeCategory && (
            <button
              onClick={onClearCategory}
              className="text-purple-400 hover:text-purple-300"
            >
              Clear
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {DISCOVERY_CATEGORIES.map((cat) => {
            const active = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                onClick={() => onCategoryClick(cat.id)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition whitespace-nowrap ${
                  active
                    ? 'bg-purple-600 text-white'
                    : 'border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Loading & Error */}
      {(searching || nearbyLoading) && (
        <div className="flex items-center gap-2 py-2 text-xs text-slate-300">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-400" />
          <span>{nearbyLoading ? 'Searching visible map area…' : 'Searching globe…'}</span>
        </div>
      )}

      {searchError && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {searchError}
        </div>
      )}

      {/* Search / Discovery Results */}
      {results.length > 0 && (
        <div className="space-y-1">
          <div className="text-xs text-slate-400">
            {activeCategory
              ? `${results.length} nearby ${activeCategory}`
              : `${results.length} results`}
          </div>
          <div className="divide-y divide-white/10 border-t border-white/10">
            {results.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-2 py-2.5 transition hover:bg-white/5 px-1.5 rounded-lg"
              >
                <button
                  onClick={() => onSelectResult(item)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-purple-400" />
                    <span className="truncate text-sm font-medium text-white">
                      {item.name}
                    </span>
                  </div>
                  <div className="mt-0.5 line-clamp-2 pl-5 text-xs text-slate-400">
                    {item.displayName}
                  </div>
                  <div className="mt-0.5 pl-5 font-mono text-[10px] tabular-nums text-slate-500">
                    {item.lat.toFixed(4)}, {item.lng.toFixed(4)}
                  </div>
                </button>
                <button
                  onClick={() => onRouteTo(item)}
                  title="Directions to here"
                  aria-label={`Directions to ${item.name}`}
                  className="shrink-0 rounded-lg border border-white/10 bg-white/5 p-2 text-slate-300 hover:bg-purple-600 hover:text-white"
                >
                  <Navigation className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Quick Global & Nigeria/Lagos Exploration Presets */}
      <div className="border-t border-white/10 pt-3">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-300">
          <Compass className="h-3.5 w-3.5 text-purple-400" />
          <span>Explore Destinations</span>
        </div>
        <div className="grid grid-cols-1 gap-1.5">
          {PRESET_PLACES.map((preset) => (
            <button
              key={preset.id}
              onClick={() => onPresetClick(preset)}
              className="group rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-left transition hover:border-purple-500/40 hover:bg-white/[0.07]"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-white group-hover:text-purple-300">
                  {preset.name}
                </span>
                <span className="truncate text-[11px] text-slate-400">{preset.region}</span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 line-clamp-1">
                {preset.description}
              </p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
