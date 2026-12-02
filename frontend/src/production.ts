import type { DailyData, Interval, SolarMetadata } from "./types";
import { toMinutes } from "./components/chartMarker";

const PRODUCTION_DEVICE_TYPES = new Set(["apsystems", "goodwe_sems"]);
const FALLBACK_PREFIXES = ["apsystems", "goodwe"];
/** Distancia máxima (min) entre la foto y el intervalo para darlo por válido. */
const MAX_GAP_MINUTES = 15;

export interface DeviceProduction {
  id: string;
  label: string;
  watts: number | null;
}

export interface ProductionBreakdown {
  devices: DeviceProduction[];
  total: number;
}

function intervalWatts(interval: Interval): number | null {
  if (interval.error) return null;
  if (typeof interval.total_w === "number") return interval.total_w;
  if (typeof interval.p1 === "number" && typeof interval.p2 === "number") return interval.p1 + interval.p2;
  return null;
}

function shortLabel(id: string): string {
  const n = /\d+$/.exec(id)?.[0] ?? "";
  if (id.startsWith("goodwe")) return n === "1" || !n ? "GoodWe" : `GoodWe ${n}`;
  if (id.startsWith("apsystems")) return `Micro ${n}`.trim();
  return id;
}

function wattsNear(data: DailyData | undefined, target: number): number | null {
  let best: Interval | null = null;
  let bestDiff = Infinity;
  for (const interval of Object.values(data?.intervals ?? {})) {
    const minutes = toMinutes(interval.iso_time?.slice(11, 16) ?? "");
    if (minutes === null) continue;
    const diff = Math.abs(minutes - target);
    if (diff < bestDiff) {
      best = interval;
      bestDiff = diff;
    }
  }
  return best && bestDiff <= MAX_GAP_MINUTES ? intervalWatts(best) : null;
}

/**
 * Potencia (W) de cada inversor y total en el intervalo más cercano a `time` ("HH:MM").
 * Devuelve null si ningún inversor tiene dato a menos de MAX_GAP_MINUTES.
 */
export function productionBreakdownAt(
  dailyData: Record<string, DailyData>,
  metadata: SolarMetadata | null,
  time: string,
): ProductionBreakdown | null {
  const target = toMinutes(time);
  if (target === null) return null;

  const ids = metadata?.devices.length
    ? metadata.devices.filter(d => PRODUCTION_DEVICE_TYPES.has(d.type)).map(d => d.id)
    : Object.keys(dailyData).filter(id => FALLBACK_PREFIXES.some(prefix => id.startsWith(prefix)));

  const devices = ids.map(id => ({ id, label: shortLabel(id), watts: wattsNear(dailyData[id], target) }));
  const known = devices.filter(d => d.watts !== null);
  if (known.length === 0) return null;
  return { devices, total: known.reduce((sum, d) => sum + (d.watts ?? 0), 0) };
}
