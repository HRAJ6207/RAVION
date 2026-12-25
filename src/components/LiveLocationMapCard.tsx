/// <reference types="google.maps" />
/**
 * RAVION Interactive Live Location Map Card (Google Maps Platform + Firebase Cloud Pins)
 *
 * Uses `@vis.gl/react-google-maps` exclusively (`APIProvider`, `Map as GoogleMap`,
 * `AdvancedMarker`, `Pin`, `InfoWindow`) with:
 * - Mandatory `mapId="DEMO_MAP_ID"` for AdvancedMarker support (CF9)
 * - Mandatory `internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}`
 * - Modern Places API (New) Autocomplete (`AutocompleteSuggestion` + `Place.fetchFields`)
 * - Explicit CSS container dimensions (CF2)
 * - Firestore real-time Saved Places pins when signed in with Google
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  APILoadingStatus,
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  Bookmark,
  BookmarkCheck,
  Cloud,
  Droplets,
  Loader2,
  MapPin,
  Maximize2,
  Navigation,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Wind,
  X,
} from 'lucide-react';
import { EnvironmentWeatherResponse } from '../services/intelligenceClient.ts';
import { usePlacesAutocomplete, ResolvedPlaceSelection } from '../hooks/usePlacesAutocomplete.ts';
import { useFirebase } from '../contexts/FirebaseContext.tsx';
import { CloudSavedPlace } from '../services/firebaseSyncService.ts';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
const DEFAULT_STANDBY_CENTER = { lat: 28.6139, lng: 77.209 }; // New Delhi neutral standby preview
const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];
const MAPS_LIBRARIES = ['marker', 'places'];

export interface LiveLocationMapCardProps {
  locationLabel: string | null;
  weatherData: EnvironmentWeatherResponse | null;
  isLoadingWeather: boolean;
  weatherError: string | null;
  geoStatus: 'idle' | 'requesting' | 'active' | 'denied' | 'unavailable';
  geoLatitude?: number;
  geoLongitude?: number;
  geoErrorMessage?: string;
  isLocationEditorOpen: boolean;
  setIsLocationEditorOpen: (open: boolean) => void;
  manualCityInput: string;
  setManualCityInput: (val: string) => void;
  onSaveManualLocation: (e: React.FormEvent) => void;
  onRequestDeviceLocation: () => void;
  onSelectResolvedPlace: (place: ResolvedPlaceSelection) => void;
  onResetLocation: () => void;
}

const MapCameraSync: React.FC<{ lat: number; lng: number; zoom: number }> = ({ lat, lng, zoom }) => {
  const map = useMap();
  useEffect(() => {
    if (!map || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
    map.panTo({ lat, lng });
    map.setZoom(zoom);
  }, [map, lat, lng, zoom]);
  return null;
};

const ActiveLocationMarker: React.FC<{
  lat: number;
  lng: number;
  title: string;
  weatherData: EnvironmentWeatherResponse | null;
  showInfoByDefault?: boolean;
}> = ({ lat, lng, title, weatherData, showInfoByDefault = false }) => {
  const [infoOpen, setInfoOpen] = useState(showInfoByDefault);
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat, lng }}
        title={title}
        onClick={() => setInfoOpen((prev) => !prev)}
      >
        <Pin
          background="#00E5FF"
          borderColor="#0284C7"
          glyphColor="#040812"
          scale={1.05}
        />
      </AdvancedMarker>
      {infoOpen && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={220}
          onCloseClick={() => setInfoOpen(false)}
        >
          <div className="text-slate-900 text-xs space-y-1 p-0.5">
            <div className="font-bold text-slate-950 leading-tight">{title}</div>
            <div className="text-[11px] font-mono text-slate-600">
              {lat.toFixed(4)}°, {lng.toFixed(4)}°
            </div>
            {weatherData && (
              <div className="text-[11px] text-sky-700 font-medium">
                {Math.round(weatherData.temperatureC)}°C · {weatherData.condition}
              </div>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
};

const SavedPinMarker: React.FC<{
  pin: CloudSavedPlace;
  onSelect: (pin: CloudSavedPlace) => void;
}> = ({ pin, onSelect }) => {
  return (
    <AdvancedMarker
      position={{ lat: pin.lat, lng: pin.lng }}
      title={`Saved Pin: ${pin.label}`}
      onClick={() => onSelect(pin)}
    >
      <Pin
        background="#8B5CF6"
        borderColor="#5B21B6"
        glyphColor="#FFFFFF"
        scale={0.9}
      />
    </AdvancedMarker>
  );
};

const PlacesAutocompleteBox: React.FC<{
  value: string;
  onChange: (val: string) => void;
  onSelectPlace: (place: ResolvedPlaceSelection) => void;
  onSubmitFallback: (e: React.FormEvent) => void;
  isLoadingWeather: boolean;
}> = ({ value, onChange, onSelectPlace, onSubmitFallback, isLoadingWeather }) => {
  const { suggestions, isLoading, error, selectSuggestion } = usePlacesAutocomplete(value);
  const [isSelecting, setIsSelecting] = useState(false);

  const handlePick = async (suggestion: google.maps.places.AutocompleteSuggestion) => {
    setIsSelecting(true);
    const resolved = await selectSuggestion(suggestion);
    setIsSelecting(false);
    if (resolved) {
      onChange(resolved.label);
      onSelectPlace(resolved);
    }
  };

  return (
    <div className="relative">
      <div className="flex gap-1.5">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3 h-3 text-cyan-400/80 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Search Google Places or city..."
            maxLength={120}
            className="w-full pl-6 pr-2 py-1 rounded-lg bg-black/70 border border-white/15 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
          />
        </div>
        <button
          type="submit"
          onClick={(e) => {
            if (suggestions.length === 0) {
              onSubmitFallback(e);
            }
          }}
          disabled={isLoadingWeather || isSelecting}
          className="px-2.5 py-1 rounded-lg bg-cyan-500/25 hover:bg-cyan-500/40 border border-cyan-400/50 text-[11px] font-semibold text-cyan-100 cursor-pointer disabled:opacity-50 shrink-0"
        >
          {isLoadingWeather || isSelecting ? '...' : 'Go'}
        </button>
      </div>

      {(isLoading || suggestions.length > 0 || error) && value.trim().length >= 2 && (
        <div className="mt-1 max-h-32 overflow-y-auto rounded-lg bg-[#050A16] border border-cyan-400/35 divide-y divide-white/10 shadow-xl z-30">
          {isLoading && (
            <div className="px-2.5 py-1.5 text-[10px] font-mono text-cyan-300 flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>Searching Google Places...</span>
            </div>
          )}
          {error && (
            <div className="px-2.5 py-1.5 text-[10px] font-mono text-amber-300">{error}</div>
          )}
          {suggestions.slice(0, 4).map((s, idx) => {
            const mainText = s.placePrediction?.mainText?.text || s.placePrediction?.text?.text || 'Place';
            const secondary = s.placePrediction?.secondaryText?.text || '';
            return (
              <button
                key={s.placePrediction?.placeId || idx}
                type="button"
                onClick={() => void handlePick(s)}
                className="w-full text-left px-2.5 py-1.5 hover:bg-cyan-500/20 transition-colors cursor-pointer"
              >
                <div className="text-[11px] font-medium text-white truncate">{mainText}</div>
                {secondary && (
                  <div className="text-[9px] text-slate-400 truncate">{secondary}</div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface LiveLocationMapCardInnerProps extends LiveLocationMapCardProps {
  mapsLoaded: boolean;
  mapsLoading: boolean;
  mapsFailed: boolean;
  onRetryMapsLoad?: () => void;
}

const LiveLocationMapCardInner: React.FC<LiveLocationMapCardInnerProps> = ({
  locationLabel,
  weatherData,
  isLoadingWeather,
  weatherError,
  geoStatus,
  geoLatitude,
  geoLongitude,
  geoErrorMessage,
  isLocationEditorOpen,
  setIsLocationEditorOpen,
  manualCityInput,
  setManualCityInput,
  onSaveManualLocation,
  onRequestDeviceLocation,
  onSelectResolvedPlace,
  onResetLocation,
  mapsLoaded,
  mapsLoading,
  mapsFailed,
  onRetryMapsLoad,
}) => {
  const { firebaseUser, savedPlaces, savePlace, removeSavedPlace, signInWithGoogle, isSigningIn } =
    useFirebase();
  const [isExplorerOpen, setIsExplorerOpen] = useState(false);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [isSavingPin, setIsSavingPin] = useState(false);
  const [pinSavedFeedback, setPinSavedFeedback] = useState<string | null>(null);

  const activeLat =
    typeof weatherData?.latitude === 'number'
      ? weatherData.latitude
      : typeof geoLatitude === 'number'
      ? geoLatitude
      : null;
  const activeLng =
    typeof weatherData?.longitude === 'number'
      ? weatherData.longitude
      : typeof geoLongitude === 'number'
      ? geoLongitude
      : null;

  const hasActiveCoords = activeLat !== null && activeLng !== null;
  const mapCenter = hasActiveCoords
    ? { lat: activeLat, lng: activeLng }
    : DEFAULT_STANDBY_CENTER;
  const mapZoom = hasActiveCoords ? 12 : 4;

  const isCurrentPinned = Boolean(
    hasActiveCoords &&
      savedPlaces.some(
        (p) => Math.abs(p.lat - activeLat) < 0.01 && Math.abs(p.lng - activeLng) < 0.01
      )
  );

  const handleSaveCurrentPin = async () => {
    if (!hasActiveCoords || isSavingPin) return;
    if (!firebaseUser) {
      await signInWithGoogle();
      return;
    }
    setIsSavingPin(true);
    setPinSavedFeedback(null);
    const saved = await savePlace({
      placeId: selectedPlaceId || `pin_${activeLat.toFixed(4)}_${activeLng.toFixed(4)}`,
      label: locationLabel || `${activeLat.toFixed(2)}°, ${activeLng.toFixed(2)}°`,
      lat: activeLat,
      lng: activeLng,
    });
    setIsSavingPin(false);
    if (saved) {
      setPinSavedFeedback('Saved to Firebase Cloud');
      setTimeout(() => setPinSavedFeedback(null), 2500);
    }
  };

  const handleSelectPlaceAndTrack = (place: ResolvedPlaceSelection) => {
    setSelectedPlaceId(place.placeId);
    onSelectResolvedPlace(place);
  };

  const handleSelectSavedPin = (pin: CloudSavedPlace) => {
    setSelectedPlaceId(pin.placeId);
    onSelectResolvedPlace({
      placeId: pin.placeId,
      label: pin.label,
      lat: pin.lat,
      lng: pin.lng,
    });
  };

  const renderMapViewport = (expanded: boolean) => {
    if (!MAPS_API_KEY || !mapsLoaded) {
      return (
        <div
          className={
            expanded
              ? 'relative w-full h-[380px] sm:h-[460px] rounded-xl overflow-hidden border border-cyan-400/35 bg-[#060E1F] flex items-center justify-center'
              : 'absolute inset-0 w-full h-full flex items-center justify-center'
          }
        >
          <svg
            className="absolute inset-0 w-full h-full opacity-55 pointer-events-none"
            viewBox="0 0 320 140"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path
              d="M0 30 L320 18 M0 62 L320 75 M0 98 L320 88 M0 125 L320 112 M48 0 L72 140 M122 0 L108 140 M196 0 L214 140 M268 0 L252 140"
              stroke="rgba(56, 189, 248, 0.25)"
              strokeWidth="1.2"
              fill="none"
            />
            <circle cx="160" cy="68" r="34" fill="none" stroke="rgba(0, 229, 255, 0.25)" strokeDasharray="4 4" />
          </svg>
          {MAPS_API_KEY && mapsLoading && (
            <div className="relative z-10 px-2.5 py-1 rounded-full bg-[#040812]/85 border border-cyan-400/30 text-[10px] font-mono text-cyan-200 flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>Loading Google Maps...</span>
            </div>
          )}
          {MAPS_API_KEY && mapsFailed && onRetryMapsLoad && !isLocationEditorOpen && (
            <button
              type="button"
              onClick={onRetryMapsLoad}
              className="relative z-10 px-2.5 py-1 rounded-full bg-[#040812]/90 hover:bg-cyan-500/20 border border-cyan-400/40 text-[10px] font-mono text-cyan-200 flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Retry Google Maps</span>
            </button>
          )}
        </div>
      );
    }

    return (
      <div
        className={
          expanded
            ? 'w-full h-[380px] sm:h-[460px] rounded-xl overflow-hidden border border-cyan-400/35'
            : 'absolute inset-0 w-full h-full'
        }
      >
        <GoogleMap
          mapId="DEMO_MAP_ID"
          defaultCenter={mapCenter}
          defaultZoom={mapZoom}
          colorScheme="DARK"
          gestureHandling={expanded ? 'greedy' : 'cooperative'}
          disableDefaultUI={!expanded}
          zoomControl={expanded}
          streetViewControl={false}
          mapTypeControl={expanded}
          fullscreenControl={false}
          internalUsageAttributionIds={ATTRIBUTION_IDS}
          style={{ width: '100%', height: '100%' }}
        >
          <MapCameraSync lat={mapCenter.lat} lng={mapCenter.lng} zoom={mapZoom} />
          {hasActiveCoords && (
            <ActiveLocationMarker
              lat={activeLat}
              lng={activeLng}
              title={locationLabel || `${activeLat.toFixed(2)}°, ${activeLng.toFixed(2)}°`}
              weatherData={weatherData}
              showInfoByDefault={expanded}
            />
          )}
          {savedPlaces.map((pin) => (
            <SavedPinMarker key={pin.id} pin={pin} onSelect={handleSelectSavedPin} />
          ))}
        </GoogleMap>
      </div>
    );
  };

  const innerCardContent = (
    <>
      <div className="revion-glass-card p-3.5 flex flex-col justify-between min-h-[196px]">
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <MapPin className="w-4 h-4 text-cyan-400 shrink-0 drop-shadow-[0_0_8px_rgba(0,229,255,0.75)]" />
            <h3 className="text-xs font-display font-bold tracking-[0.14em] text-slate-100 uppercase truncate">
              LIVE LOCATION
            </h3>
            {MAPS_API_KEY && (
              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 shrink-0">
                GOOGLE MAPS
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {hasActiveCoords && (
              <button
                type="button"
                onClick={() => void handleSaveCurrentPin()}
                disabled={isSavingPin || isSigningIn}
                className={`p-1 rounded-lg border transition-colors cursor-pointer ${
                  isCurrentPinned
                    ? 'bg-violet-500/25 border-violet-400/60 text-violet-200'
                    : 'bg-white/5 hover:bg-cyan-500/20 border-white/10 text-slate-300 hover:text-cyan-200'
                }`}
                title={
                  firebaseUser
                    ? isCurrentPinned
                      ? 'Saved in Firebase Cloud'
                      : 'Save this pin to Firebase Cloud'
                    : 'Sign in with Google to save pins to Firebase Cloud'
                }
                aria-label="Save location pin to cloud"
              >
                {isSavingPin ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : isCurrentPinned ? (
                  <BookmarkCheck className="w-3.5 h-3.5" />
                ) : (
                  <Bookmark className="w-3.5 h-3.5" />
                )}
              </button>
            )}
            {MAPS_API_KEY && mapsLoaded && (
              <button
                type="button"
                onClick={() => setIsExplorerOpen(true)}
                className="p-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-cyan-300 transition-colors cursor-pointer"
                title="Expand interactive Google Map & saved places"
                aria-label="Expand interactive map"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setManualCityInput(locationLabel || '');
                setIsLocationEditorOpen(!isLocationEditorOpen);
              }}
              className="p-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-cyan-300 transition-colors cursor-pointer"
              title="Configure opt-in location"
              aria-label="Location settings"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Interactive Google Map Canvas with explicit height (CF2) */}
        <div className="relative flex-1 rounded-[14px] overflow-hidden border border-cyan-500/25 bg-[#060E1F] min-h-[144px] h-[144px] flex flex-col justify-end p-2.5">
          {renderMapViewport(false)}

          {/* Subtle gradient scrim at bottom so pills remain crisp over dark map tiles */}
          <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[#040812]/90 via-[#040812]/45 to-transparent pointer-events-none" />

          {/* Live Ambient Weather Overlay Pill */}
          {!isLocationEditorOpen && (weatherData || isLoadingWeather || pinSavedFeedback) && (
            <div
              className="relative z-10 mb-auto flex items-center justify-between gap-2 px-2.5 py-1 rounded-xl bg-[#040812]/85 border border-cyan-400/35 text-[11px] backdrop-blur-md"
              title={
                weatherData
                  ? `Open-Meteo live weather · Humidity ${weatherData.humidity ?? 'N/A'}% · Wind ${weatherData.windKmh ?? 'N/A'} km/h`
                  : 'Fetching ambient weather'
              }
            >
              {pinSavedFeedback ? (
                <span className="flex items-center gap-1.5 text-emerald-300 font-mono text-[10px]">
                  <Cloud className="w-3 h-3" />
                  <span>{pinSavedFeedback}</span>
                </span>
              ) : isLoadingWeather ? (
                <span className="flex items-center gap-1.5 text-cyan-200 font-mono text-[10px]">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Fetching live weather...</span>
                </span>
              ) : weatherData ? (
                <>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono font-bold text-white tabular-nums">
                      {Math.round(weatherData.temperatureC)}°C
                    </span>
                    <span className="text-cyan-200/90 truncate">{weatherData.condition}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] font-mono text-slate-300 shrink-0">
                    {weatherData.humidity !== null && (
                      <span className="inline-flex items-center gap-0.5">
                        <Droplets className="w-3 h-3 text-sky-400" />
                        {Math.round(weatherData.humidity)}%
                      </span>
                    )}
                    {weatherData.windKmh !== null && (
                      <span className="inline-flex items-center gap-0.5">
                        <Wind className="w-3 h-3 text-cyan-300" />
                        {Math.round(weatherData.windKmh)}
                      </span>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          )}

          {/* Inline Opt-In Location Editor with Modern Places API (New) Autocomplete */}
          {isLocationEditorOpen ? (
            <form
              onSubmit={onSaveManualLocation}
              className="relative z-20 rounded-xl bg-[#050A16]/95 border border-cyan-400/50 p-2.5 flex flex-col gap-2 backdrop-blur-xl shadow-2xl"
            >
              <div className="flex items-center justify-between text-[10px] font-mono text-cyan-300">
                <span>GOOGLE PLACES &amp; OPT-IN GPS</span>
                <button
                  type="button"
                  onClick={() => setIsLocationEditorOpen(false)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                  aria-label="Close location editor"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {MAPS_API_KEY && mapsLoaded ? (
                <PlacesAutocompleteBox
                  value={manualCityInput}
                  onChange={setManualCityInput}
                  onSelectPlace={handleSelectPlaceAndTrack}
                  onSubmitFallback={onSaveManualLocation}
                  isLoadingWeather={isLoadingWeather}
                />
              ) : (
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={manualCityInput}
                    onChange={(e) => setManualCityInput(e.target.value)}
                    placeholder="City name (e.g. Tokyo, London)"
                    maxLength={60}
                    className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-black/60 border border-white/15 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                  <button
                    type="submit"
                    disabled={isLoadingWeather}
                    className="px-2.5 py-1 rounded-lg bg-cyan-500/25 hover:bg-cyan-500/40 border border-cyan-400/50 text-[11px] font-semibold text-cyan-100 cursor-pointer disabled:opacity-50"
                  >
                    {isLoadingWeather ? '...' : 'Fetch'}
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={onRequestDeviceLocation}
                  disabled={geoStatus === 'requesting' || isLoadingWeather}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-cyan-500/20 border border-cyan-400/30 text-[10px] font-mono text-cyan-200 cursor-pointer disabled:opacity-50"
                >
                  <Navigation className="w-3 h-3" />
                  <span>{geoStatus === 'requesting' ? 'Locating...' : 'Use Device GPS'}</span>
                </button>
                {locationLabel && (
                  <button
                    type="button"
                    onClick={onResetLocation}
                    className="text-[10px] font-mono text-slate-400 hover:text-rose-300 cursor-pointer"
                  >
                    Reset Standby
                  </button>
                )}
              </div>
              {(geoErrorMessage || weatherError) && (
                <p className="text-[10px] text-amber-300 font-mono leading-snug">
                  {weatherError || geoErrorMessage}
                </p>
              )}
            </form>
          ) : (
            <div className="relative z-10 flex items-center justify-between gap-2">
              <div
                className="px-2.5 py-1 rounded-full bg-[#040812]/90 border border-white/15 text-[11px] font-medium text-slate-100 truncate max-w-[54%]"
                title={locationLabel || 'Location Standby'}
              >
                {locationLabel || 'Location Standby'}
              </div>

              <button
                type="button"
                onClick={() => {
                  setManualCityInput(locationLabel || '');
                  setIsLocationEditorOpen(true);
                }}
                className="px-2.5 py-1 rounded-full bg-[#061326]/92 hover:bg-cyan-500/20 border border-cyan-400/60 text-[11px] font-medium text-cyan-200 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer shrink-0 shadow-[0_0_12px_rgba(0,229,255,0.2)]"
              >
                <RefreshCw className="w-3 h-3 text-cyan-300" />
                <span>Change Location</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Expanded Interactive Google Maps + Firebase Saved Places Explorer Modal */}
      {isExplorerOpen && MAPS_API_KEY && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ravion-map-explorer-title"
        >
          <div className="revion-glass-card w-full max-w-4xl p-5 flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
              <div className="flex items-center gap-2.5">
                <MapPin className="w-5 h-5 text-cyan-400" />
                <div>
                  <h2 id="ravion-map-explorer-title" className="text-sm font-display font-bold text-white">
                    RAVION Live Map Explorer
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Google Maps Platform &amp; Places (New) · Cloud pins synced via Firebase Firestore
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsExplorerOpen(false)}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                aria-label="Close map explorer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={onSaveManualLocation}
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
            >
              <div className="flex-1">
                <PlacesAutocompleteBox
                  value={manualCityInput}
                  onChange={setManualCityInput}
                  onSelectPlace={handleSelectPlaceAndTrack}
                  onSubmitFallback={onSaveManualLocation}
                  isLoadingWeather={isLoadingWeather}
                />
              </div>
              <button
                type="button"
                onClick={onRequestDeviceLocation}
                disabled={geoStatus === 'requesting' || isLoadingWeather}
                className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-cyan-500/20 border border-cyan-400/40 text-xs font-mono text-cyan-200 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Navigation className="w-3.5 h-3.5" />
                <span>{geoStatus === 'requesting' ? 'Locating...' : 'Use Device GPS'}</span>
              </button>
              {hasActiveCoords && (
                <button
                  type="button"
                  onClick={() => void handleSaveCurrentPin()}
                  disabled={isSavingPin || isSigningIn}
                  className="px-3 py-1.5 rounded-lg bg-violet-500/25 hover:bg-violet-500/35 border border-violet-400/50 text-xs font-semibold text-violet-100 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSavingPin ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Bookmark className="w-3.5 h-3.5" />
                  )}
                  <span>{firebaseUser ? 'Save Pin to Cloud' : 'Sign In & Save Pin'}</span>
                </button>
              )}
            </form>

            {renderMapViewport(true)}

            {/* Firebase Cloud Saved Pins Strip */}
            <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono uppercase tracking-wider text-violet-300 flex items-center gap-1.5">
                  <Cloud className="w-3.5 h-3.5" />
                  <span>Firebase Saved Pins ({savedPlaces.length})</span>
                </span>
                {!firebaseUser && (
                  <button
                    type="button"
                    onClick={() => void signInWithGoogle()}
                    disabled={isSigningIn}
                    className="px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-[11px] font-medium text-cyan-200 cursor-pointer"
                  >
                    {isSigningIn ? 'Connecting...' : 'Connect Google Cloud Sync'}
                  </button>
                )}
              </div>

              {savedPlaces.length === 0 ? (
                <p className="text-[11px] text-slate-400">
                  {firebaseUser
                    ? 'Search for a place or enable GPS, then click "Save Pin to Cloud" to sync favorite locations across devices.'
                    : 'Connect your Google account to sync pinned locations in Firestore.'}
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {savedPlaces.map((pin) => (
                    <div
                      key={pin.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-violet-500/15 border border-violet-400/40 text-[11px] text-violet-100"
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectSavedPin(pin)}
                        className="hover:text-cyan-200 transition-colors cursor-pointer truncate max-w-[180px]"
                      >
                        {pin.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeSavedPlace(pin.id)}
                        className="text-slate-400 hover:text-rose-300 cursor-pointer"
                        aria-label={`Delete saved pin ${pin.label}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );

  return innerCardContent;
};

const MapsStatusBridge: React.FC<{
  cardProps: LiveLocationMapCardProps;
  hasLoadError: boolean;
  onRetryMapsLoad: () => void;
}> = ({ cardProps, hasLoadError, onRetryMapsLoad }) => {
  const status = useApiLoadingStatus();
  const mapsLoaded = status === APILoadingStatus.LOADED && !hasLoadError;
  const mapsFailed =
    hasLoadError ||
    status === APILoadingStatus.FAILED ||
    status === APILoadingStatus.AUTH_FAILURE;
  const mapsLoading = !mapsLoaded && !mapsFailed;

  return (
    <LiveLocationMapCardInner
      {...cardProps}
      mapsLoaded={mapsLoaded}
      mapsLoading={mapsLoading}
      mapsFailed={mapsFailed}
      onRetryMapsLoad={onRetryMapsLoad}
    />
  );
};

export const LiveLocationMapCard: React.FC<LiveLocationMapCardProps> = (props) => {
  const [hasLoadError, setHasLoadError] = useState(false);
  const [providerAttempt, setProviderAttempt] = useState(0);

  const handleApiLoad = useCallback(() => {
    setHasLoadError(false);
  }, []);

  const handleApiError = useCallback((err: unknown) => {
    setHasLoadError(true);
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
  }, []);

  const handleRetryMapsLoad = useCallback(() => {
    if (typeof document !== 'undefined') {
      document
        .querySelectorAll('script[src*="maps.googleapis.com/maps/api/js"]')
        .forEach((el) => el.remove());
    }
    setHasLoadError(false);
    setProviderAttempt((prev) => prev + 1);
  }, []);

  if (!MAPS_API_KEY) {
    return (
      <LiveLocationMapCardInner
        {...props}
        mapsLoaded={false}
        mapsLoading={false}
        mapsFailed={false}
      />
    );
  }

  return (
    <APIProvider
      key={providerAttempt}
      apiKey={MAPS_API_KEY}
      libraries={MAPS_LIBRARIES}
      language="en"
      region="US"
      authReferrerPolicy="origin"
      onLoad={handleApiLoad}
      onError={handleApiError}
    >
      <MapsStatusBridge
        cardProps={props}
        hasLoadError={hasLoadError}
        onRetryMapsLoad={handleRetryMapsLoad}
      />
    </APIProvider>
  );
};
