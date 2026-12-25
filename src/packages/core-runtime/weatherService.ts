/**
 * REVION Environment Weather & Geocoding Service (Open-Meteo, Zero API Key)
 *
 * Strictly calls only hardcoded HTTPS Open-Meteo endpoints:
 * - https://geocoding-api.open-meteo.com/v1/search
 * - https://api.open-meteo.com/v1/forecast
 *
 * Validates all coordinate and city inputs server-side and returns normalized
 * ambient weather telemetry without requiring any external API key.
 */

export interface EnvironmentWeatherResult {
  temperatureC: number;
  humidity: number;
  windKmh: number;
  weatherCode: number;
  condition: string;
  locationLabel: string;
  latitude: number;
  longitude: number;
  observedAt: string;
  source: 'OPEN_METEO';
}

export class WeatherServiceError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = 'WeatherServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

type FetchLike = typeof fetch;

let customWeatherFetch: FetchLike | null = null;

/**
 * Test hook for deterministic unit tests without live external network requests.
 */
export function setWeatherFetchImplementation(impl: FetchLike | null): void {
  customWeatherFetch = impl;
}

export function describeWmoWeatherCode(code: number): string {
  switch (code) {
    case 0:
      return 'Clear Sky';
    case 1:
      return 'Mainly Clear';
    case 2:
      return 'Partly Cloudy';
    case 3:
      return 'Overcast';
    case 45:
    case 48:
      return 'Foggy';
    case 51:
    case 53:
    case 55:
      return 'Drizzle';
    case 56:
    case 57:
      return 'Freezing Drizzle';
    case 61:
    case 63:
    case 65:
      return 'Rain';
    case 66:
    case 67:
      return 'Freezing Rain';
    case 71:
    case 73:
    case 75:
    case 77:
      return 'Snow';
    case 80:
    case 81:
    case 82:
      return 'Rain Showers';
    case 85:
    case 86:
      return 'Snow Showers';
    case 95:
      return 'Thunderstorm';
    case 96:
    case 99:
      return 'Thunderstorm & Hail';
    default:
      return 'Ambient Conditions';
  }
}

function buildTimeoutSignal(ms: number): AbortSignal | undefined {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  return undefined;
}

export async function fetchEnvironmentWeather(params: {
  lat?: number;
  lon?: number;
  city?: string;
}): Promise<EnvironmentWeatherResult> {
  const fetchFn = customWeatherFetch || fetch;

  let resolvedLat: number | undefined;
  let resolvedLon: number | undefined;
  let resolvedLabel = '';

  const cleanedCity =
    typeof params.city === 'string'
      ? params.city.replace(/[\u0000-\u001F\u007F]/g, '').trim()
      : '';

  const hasCoords =
    typeof params.lat === 'number' &&
    typeof params.lon === 'number' &&
    Number.isFinite(params.lat) &&
    Number.isFinite(params.lon);

  if (hasCoords) {
    if (params.lat! < -90 || params.lat! > 90 || params.lon! < -180 || params.lon! > 180) {
      throw new WeatherServiceError(
        'Latitude must be between -90 and 90, and longitude between -180 and 180.',
        400,
        'INVALID_COORDINATES'
      );
    }
    resolvedLat = params.lat!;
    resolvedLon = params.lon!;
    resolvedLabel = cleanedCity || `${resolvedLat.toFixed(2)}°, ${resolvedLon.toFixed(2)}°`;
  } else if (cleanedCity) {
    if (cleanedCity.length > 80) {
      throw new WeatherServiceError(
        'City query must be 80 characters or fewer.',
        400,
        'INVALID_CITY'
      );
    }

    const geoUrl = new URL('https://geocoding-api.open-meteo.com/v1/search');
    geoUrl.searchParams.set('name', cleanedCity);
    geoUrl.searchParams.set('count', '1');
    geoUrl.searchParams.set('language', 'en');
    geoUrl.searchParams.set('format', 'json');

    let geoRes: Response;
    try {
      geoRes = await fetchFn(geoUrl.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: buildTimeoutSignal(8000),
      });
    } catch {
      throw new WeatherServiceError(
        'Unable to reach Open-Meteo geocoding service. Check network connectivity and retry.',
        502,
        'WEATHER_UPSTREAM_UNREACHABLE'
      );
    }

    if (!geoRes.ok) {
      throw new WeatherServiceError(
        `Open-Meteo geocoding returned HTTP ${geoRes.status}.`,
        502,
        'WEATHER_UPSTREAM_ERROR'
      );
    }

    const geoJson = (await geoRes.json()) as {
      results?: Array<{
        name?: string;
        admin1?: string;
        country?: string;
        latitude?: number;
        longitude?: number;
      }>;
    };

    const topMatch = Array.isArray(geoJson.results) ? geoJson.results[0] : undefined;
    if (
      !topMatch ||
      typeof topMatch.latitude !== 'number' ||
      typeof topMatch.longitude !== 'number'
    ) {
      throw new WeatherServiceError(
        `No matching location found for "${cleanedCity}". Try a nearby city name.`,
        404,
        'LOCATION_NOT_FOUND'
      );
    }

    resolvedLat = topMatch.latitude;
    resolvedLon = topMatch.longitude;
    const labelParts = [topMatch.name, topMatch.country].filter(
      (part): part is string => typeof part === 'string' && part.trim().length > 0
    );
    resolvedLabel = labelParts.length > 0 ? labelParts.join(', ') : cleanedCity;
  } else {
    throw new WeatherServiceError(
      'Provide valid lat and lon query parameters or a city name.',
      400,
      'MISSING_LOCATION'
    );
  }

  const forecastUrl = new URL('https://api.open-meteo.com/v1/forecast');
  forecastUrl.searchParams.set('latitude', String(resolvedLat));
  forecastUrl.searchParams.set('longitude', String(resolvedLon));
  forecastUrl.searchParams.set(
    'current',
    'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m'
  );

  let weatherRes: Response;
  try {
    weatherRes = await fetchFn(forecastUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: buildTimeoutSignal(8000),
    });
  } catch {
    throw new WeatherServiceError(
      'Unable to reach Open-Meteo weather service. Check network connectivity and retry.',
      502,
      'WEATHER_UPSTREAM_UNREACHABLE'
    );
  }

  if (!weatherRes.ok) {
    throw new WeatherServiceError(
      `Open-Meteo weather service returned HTTP ${weatherRes.status}.`,
      502,
      'WEATHER_UPSTREAM_ERROR'
    );
  }

  const weatherJson = (await weatherRes.json()) as {
    current?: {
      temperature_2m?: number;
      relative_humidity_2m?: number;
      weather_code?: number;
      wind_speed_10m?: number;
      time?: string;
    };
  };

  const current = weatherJson.current;
  if (!current || typeof current.temperature_2m !== 'number') {
    throw new WeatherServiceError(
      'Open-Meteo returned an incomplete current weather payload.',
      502,
      'WEATHER_PAYLOAD_INVALID'
    );
  }

  const weatherCode = typeof current.weather_code === 'number' ? current.weather_code : 0;

  return {
    temperatureC: Math.round(current.temperature_2m * 10) / 10,
    humidity:
      typeof current.relative_humidity_2m === 'number'
        ? Math.round(current.relative_humidity_2m)
        : 0,
    windKmh:
      typeof current.wind_speed_10m === 'number'
        ? Math.round(current.wind_speed_10m * 10) / 10
        : 0,
    weatherCode,
    condition: describeWmoWeatherCode(weatherCode),
    locationLabel: resolvedLabel,
    latitude: resolvedLat,
    longitude: resolvedLon,
    observedAt: current.time || new Date().toISOString(),
    source: 'OPEN_METEO',
  };
}
