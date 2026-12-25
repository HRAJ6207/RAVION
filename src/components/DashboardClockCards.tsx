/**
 * Isolated Clock, Header Status Pill, & World Time Dashboard Cards
 *
 * Keeps all 1-second timer intervals strictly isolated inside React.memo leaf
 * components so the parent Dashboard and TopNavigation trees never re-render every second.
 */
import React, { useEffect, useState } from 'react';
import { Globe, Calendar, CloudOff, MapPin, Sun, CloudSun, Cloud, CloudRain } from 'lucide-react';
import { EnvironmentWeatherResponse } from '../services/intelligenceClient.ts';

interface AnalogClockProps {
  time: Date;
}

const NeonAnalogClock: React.FC<AnalogClockProps> = ({ time }) => {
  const seconds = time.getSeconds();
  const minutes = time.getMinutes();
  const hours = time.getHours() % 12;

  const secDeg = (seconds / 60) * 360;
  const minDeg = ((minutes + seconds / 60) / 60) * 360;
  const hrDeg = ((hours + minutes / 60) / 12) * 360;

  return (
    <div className="relative w-[96px] h-[96px] sm:w-[104px] sm:h-[104px] shrink-0">
      <svg
        viewBox="0 0 120 120"
        className="w-full h-full drop-shadow-[0_0_14px_rgba(0,229,255,0.28)]"
        aria-label="Live analog clock"
      >
        <defs>
          <radialGradient id="revionClockFace" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#0B162C" />
            <stop offset="85%" stopColor="#050A16" />
            <stop offset="100%" stopColor="#030712" />
          </radialGradient>
          <linearGradient id="revionClockRim" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#00E5FF" />
            <stop offset="50%" stopColor="#38BDF8" />
            <stop offset="100%" stopColor="#8B5CF6" />
          </linearGradient>
        </defs>

        {/* Outer Glow Ring */}
        <circle
          cx="60"
          cy="60"
          r="55"
          fill="url(#revionClockFace)"
          stroke="url(#revionClockRim)"
          strokeWidth="2.2"
        />
        <circle
          cx="60"
          cy="60"
          r="49"
          fill="none"
          stroke="rgba(0, 229, 255, 0.16)"
          strokeWidth="1"
        />

        {/* 12 Hour Ticks */}
        {Array.from({ length: 12 }).map((_, i) => {
          const angle = (i * 30 * Math.PI) / 180;
          const isQuarter = i % 3 === 0;
          const rOuter = 49;
          const rInner = isQuarter ? 41 : 44;
          const x1 = 60 + rInner * Math.sin(angle);
          const y1 = 60 - rInner * Math.cos(angle);
          const x2 = 60 + rOuter * Math.sin(angle);
          const y2 = 60 - rOuter * Math.cos(angle);
          return (
            <line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={isQuarter ? '#67E8F9' : 'rgba(148, 163, 184, 0.45)'}
              strokeWidth={isQuarter ? 2 : 1.2}
              strokeLinecap="round"
            />
          );
        })}

        {/* Quarter Numerals */}
        <text x="60" y="25" textAnchor="middle" fill="#CBD5E1" fontSize="8.5" fontFamily="JetBrains Mono, monospace" fontWeight="600">
          12
        </text>
        <text x="97" y="63" textAnchor="middle" fill="#CBD5E1" fontSize="8.5" fontFamily="JetBrains Mono, monospace" fontWeight="600">
          3
        </text>
        <text x="60" y="101" textAnchor="middle" fill="#CBD5E1" fontSize="8.5" fontFamily="JetBrains Mono, monospace" fontWeight="600">
          6
        </text>
        <text x="23" y="63" textAnchor="middle" fill="#CBD5E1" fontSize="8.5" fontFamily="JetBrains Mono, monospace" fontWeight="600">
          9
        </text>

        {/* Hour Hand */}
        <line
          x1="60"
          y1="60"
          x2="60"
          y2="34"
          stroke="#F8FAFC"
          strokeWidth="2.8"
          strokeLinecap="round"
          transform={`rotate(${hrDeg} 60 60)`}
        />

        {/* Minute Hand */}
        <line
          x1="60"
          y1="60"
          x2="60"
          y2="23"
          stroke="#67E8F9"
          strokeWidth="2"
          strokeLinecap="round"
          transform={`rotate(${minDeg} 60 60)`}
        />

        {/* Second Hand */}
        <line
          x1="60"
          y1="68"
          x2="60"
          y2="19"
          stroke="#00E5FF"
          strokeWidth="1.2"
          strokeLinecap="round"
          transform={`rotate(${secDeg} 60 60)`}
        />

        {/* Center Pivot */}
        <circle cx="60" cy="60" r="3.5" fill="#00E5FF" stroke="#E0F9FF" strokeWidth="1.2" />
      </svg>
    </div>
  );
};

/**
 * Isolated Header System Status + Live Ticking Date/Time Pill
 */
export const LiveHeaderStatusPill: React.FC<{ isOnline?: boolean }> = React.memo(
  ({ isOnline = true }) => {
    const [now, setNow] = useState<Date>(() => new Date());

    useEffect(() => {
      const timer = setInterval(() => setNow(new Date()), 1000);
      return () => clearInterval(timer);
    }, []);

    const dateStr = now.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });

    const timeStr = now.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });

    return (
      <div className="revion-header-pill hidden lg:flex items-center gap-3 px-4 py-2 rounded-full text-xs shrink-0">
        <div className="flex items-center gap-2 font-medium">
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              isOnline
                ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]'
                : 'bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.9)]'
            }`}
          />
          <span className={isOnline ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-semibold'}>
            {isOnline ? 'Online' : 'Offline'}
          </span>
        </div>

        <span className="h-3.5 w-[1px] bg-white/15" />

        <div className="flex items-center gap-2 text-slate-200 tabular-nums whitespace-nowrap">
          <Calendar className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
          <span>{dateStr}</span>
          <span className="text-slate-500">•</span>
          <span className="font-semibold text-white">{timeStr}</span>
        </div>
      </div>
    );
  }
);

export interface WorldTimeCardProps {
  locationLabel?: string | null;
  weatherData?: EnvironmentWeatherResponse | null;
}

/**
 * Flagship World Time Card — Glowing Neon Cyan Analog Clock + Large Digital Time, Date & Honest Timezone/Weather Status
 */
export const WorldTimeCard: React.FC<WorldTimeCardProps> = React.memo(
  ({ locationLabel, weatherData = null }) => {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const hoursMinutes = now.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  const [timeDigits, meridiem] = hoursMinutes.split(' ');

  const dateLine = now.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  let localTimezone = 'Local Time';
  try {
    localTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local Time';
  } catch {
    localTimezone = 'Local Time';
  }

  return (
    <div className="revion-glass-card p-4 flex flex-col justify-between min-h-[168px]">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-cyan-400 drop-shadow-[0_0_8px_rgba(0,229,255,0.75)]" />
          <h3 className="text-xs font-display font-bold tracking-[0.14em] text-slate-100 uppercase">
            WORLD TIME
          </h3>
        </div>
        <span className="text-[10px] font-mono text-cyan-300/80 truncate max-w-[115px]" title={localTimezone}>
          {localTimezone.split('/').pop()?.replace(/_/g, ' ') || 'Local'}
        </span>
      </div>

      <div className="flex items-center justify-between gap-3 my-auto">
        <NeonAnalogClock time={now} />

        <div className="flex flex-col items-end text-right min-w-0 flex-1">
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <span className="text-2xl sm:text-[26px] font-display font-bold tracking-tight text-white leading-none">
              {timeDigits}
            </span>
            <span className="text-xs font-mono font-semibold text-cyan-300">
              {meridiem || ''}
            </span>
          </div>

          <div className="text-xs text-slate-300 font-medium mt-1.5 tabular-nums">
            {dateLine}
          </div>

          <div className="mt-2.5 flex flex-col items-end gap-0.5 text-[11px] text-slate-400 min-w-0 max-w-full">
            {weatherData ? (
              <>
                <div className="flex items-center justify-end gap-1.5 text-cyan-200 font-semibold">
                  {weatherData.weatherCode === 0 ? (
                    <Sun className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  ) : weatherData.weatherCode <= 2 ? (
                    <CloudSun className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  ) : weatherData.weatherCode >= 51 ? (
                    <CloudRain className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                  ) : (
                    <Cloud className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                  )}
                  <span className="tabular-nums text-white">
                    {Math.round(weatherData.temperatureC)}°C
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="truncate max-w-[96px]" title={weatherData.condition}>
                    {weatherData.condition}
                  </span>
                </div>
                <div className="flex items-center justify-end gap-1 text-[10px] text-slate-400 max-w-full">
                  <MapPin className="w-3 h-3 text-cyan-400/80 shrink-0" />
                  <span className="truncate" title={locationLabel || weatherData.locationLabel}>
                    {locationLabel || weatherData.locationLabel}
                  </span>
                </div>
              </>
            ) : locationLabel ? (
              <div className="flex items-center justify-end gap-1.5 max-w-full">
                <MapPin className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span className="truncate text-cyan-200/90" title={locationLabel}>
                  {locationLabel}
                </span>
              </div>
            ) : (
              <div className="flex items-center justify-end gap-1.5 max-w-full">
                <CloudOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span className="truncate">Weather: Standby (Opt-in)</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

/**
 * Legacy export preserved for backward compatibility
 */
export const LiveClockCard: React.FC = WorldTimeCard;
