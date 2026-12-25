/// <reference types="google.maps" />
/**
 * Modern Places API (New) Autocomplete Hook
 *
 * Uses `AutocompleteSuggestion.fetchAutocompleteSuggestions` + `AutocompleteSessionToken`
 * + `place.fetchFields` via `@vis.gl/react-google-maps` `useMapsLibrary('places')`.
 * Zero legacy `PlacesService` / `AutocompleteService` usage.
 * Includes Tier 2 Google Maps Platform quota detection (`gmp-quota-exceeded`).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';

export interface ResolvedPlaceSelection {
  placeId: string;
  label: string;
  formattedAddress?: string;
  lat: number;
  lng: number;
}

export interface UsePlacesAutocompleteReturn {
  suggestions: google.maps.places.AutocompleteSuggestion[];
  isLoading: boolean;
  error: string | null;
  selectSuggestion: (
    suggestion: google.maps.places.AutocompleteSuggestion
  ) => Promise<ResolvedPlaceSelection | null>;
  retry: () => void;
  resetSession: () => void;
}

function isQuotaExceededError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const status = typeof (err as any)?.status === 'string' ? (err as any).status : '';
  const code = (err as any)?.code;
  return (
    code === 429 ||
    status === 'RESOURCE_EXHAUSTED' ||
    status === 'OVER_QUERY_LIMIT' ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OverQuotaMapError') ||
    msg.includes('QuotaExceededError') ||
    msg.includes('429')
  );
}

function dispatchQuotaExceeded(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

export function usePlacesAutocomplete(inputString: string): UsePlacesAutocompleteReturn {
  const placesLib = useMapsLibrary('places');

  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);

  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const trimmed = inputString.trim();

  useEffect(() => {
    if (!placesLib) return;

    if (trimmed.length < 2) {
      lastFetchedKeyRef.current = null;
      setSuggestions((prev) => (prev.length > 0 ? [] : prev));
      setError(null);
      setIsLoading(false);
      return;
    }

    const requestKey = `${trimmed}::${retryCount}`;
    if (lastFetchedKeyRef.current === requestKey) return;

    let cancelled = false;
    let completed = false;

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      lastFetchedKeyRef.current = requestKey;

      const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }

      setIsLoading(true);
      setError(null);

      AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: trimmed,
        sessionToken: sessionTokenRef.current,
        language: 'en',
      })
        .then((res) => {
          if (cancelled) return;
          completed = true;
          setSuggestions(Array.isArray(res?.suggestions) ? res.suggestions : []);
          setIsLoading(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          completed = true;
          setSuggestions([]);
          setIsLoading(false);
          if (isQuotaExceededError(err)) {
            dispatchQuotaExceeded();
            setError('Google Maps Places quota reached.');
          } else {
            setError(err instanceof Error ? err.message : 'Unable to load place suggestions.');
          }
          console.error('Places Autocomplete request failed:', err);
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      if (!completed) {
        if (lastFetchedKeyRef.current === requestKey) {
          lastFetchedKeyRef.current = null;
        }
        setIsLoading(false);
      }
    };
  }, [placesLib, trimmed, retryCount]);

  const selectSuggestion = useCallback(
    async (
      suggestion: google.maps.places.AutocompleteSuggestion
    ): Promise<ResolvedPlaceSelection | null> => {
      const prediction = suggestion.placePrediction;
      if (!prediction) return null;

      try {
        const place = prediction.toPlace();
        await place.fetchFields({
          fields: ['id', 'displayName', 'formattedAddress', 'location'],
        });

        // Complete the Pro-tier session by resetting the token after Place Details
        sessionTokenRef.current = null;
        lastFetchedKeyRef.current = null;
        setSuggestions([]);
        setError(null);

        const loc = place.location;
        if (!loc) return null;

        const lat = typeof loc.lat === 'function' ? loc.lat() : Number(loc.lat);
        const lng = typeof loc.lng === 'function' ? loc.lng() : Number(loc.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

        const label =
          place.displayName ||
          prediction.mainText?.text ||
          place.formattedAddress ||
          `${lat.toFixed(3)}°, ${lng.toFixed(3)}°`;

        return {
          placeId: place.id || prediction.placeId || `pin_${lat.toFixed(4)}_${lng.toFixed(4)}`,
          label,
          formattedAddress: place.formattedAddress || undefined,
          lat,
          lng,
        };
      } catch (err: unknown) {
        if (isQuotaExceededError(err)) {
          dispatchQuotaExceeded();
          setError('Google Maps Places quota reached.');
        } else {
          setError(err instanceof Error ? err.message : 'Unable to fetch place details.');
        }
        console.error('Place.fetchFields failed:', err);
        return null;
      }
    },
    []
  );

  const retry = useCallback(() => {
    lastFetchedKeyRef.current = null;
    setError(null);
    setRetryCount((c) => c + 1);
  }, []);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    lastFetchedKeyRef.current = null;
    setError(null);
    setSuggestions([]);
    setIsLoading(false);
  }, []);

  return {
    suggestions,
    isLoading,
    error,
    selectSuggestion,
    retry,
    resetSession,
  };
}
