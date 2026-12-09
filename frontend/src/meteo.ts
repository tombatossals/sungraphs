import type { DailyData } from "./types";
import { nearestLabelIndex } from "./components/chartMarker";

/** Dispositivo de la estación meteorológica; sus samples llegan como `meteo1-<sample>`. */
export const METEO_DEVICE = "meteo1";
const PREFIX = `${METEO_DEVICE}-`;
const SLOT_SECONDS = 600;

function slotLabel(epochSeconds: number): string {
  const date = new Date(epochSeconds * 1000);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function meteoEntries(dailyData: Record<string, DailyData>) {
  return Object.entries(dailyData).filter(([key]) => key.startsWith(PREFIX));
}

function numericValue(daily: DailyData | undefined, timestamp: string): number | null {
  const interval = daily?.intervals[timestamp];
  if (!interval || interval.error) return null;
  return typeof interval.value === "number" && Number.isFinite(interval.value) ? interval.value : null;
}

export function hasMeteo(dailyData: Record<string, DailyData>): boolean {
  return meteoEntries(dailyData).some(([, daily]) =>
    Object.keys(daily.intervals).some(timestamp => numericValue(daily, timestamp) !== null),
  );
}

/** Unión ordenada de los slots de la estación y su hora "HH:MM". */
export function meteoTimeline(dailyData: Record<string, DailyData>): { timestamps: string[]; labels: string[] } {
  const isoBySlot = new Map<string, string>();
  for (const [, daily] of meteoEntries(dailyData)) {
    for (const [timestamp, interval] of Object.entries(daily.intervals)) {
      if (!isoBySlot.has(timestamp)) isoBySlot.set(timestamp, interval.iso_time);
    }
  }
  const present = Array.from(isoBySlot.keys()).map(Number).sort((a, b) => a - b);
  // Se rellenan los tramos de 10 min que faltan (colector parado): así las
  // gráficas muestran un hueco en vez de unir los puntos de ambos lados.
  const timestamps: string[] = [];
  for (let i = 0; i < present.length; i++) {
    timestamps.push(String(present[i]));
    for (let ts = present[i] + SLOT_SECONDS; i + 1 < present.length && ts < present[i + 1]; ts += SLOT_SECONDS) {
      timestamps.push(String(ts));
    }
  }
  return { timestamps, labels: timestamps.map(ts => isoBySlot.get(ts)?.slice(11, 16) ?? slotLabel(Number(ts))) };
}

export function meteoSeries(
  dailyData: Record<string, DailyData>,
  sampleId: string,
  timestamps: string[],
): (number | null)[] {
  const daily = dailyData[`${PREFIX}${sampleId}`];
  return timestamps.map(timestamp => numericValue(daily, timestamp));
}

/**
 * Lluvia de cada tramo a partir del contador acumulado de la estación.
 * Un hueco queda en null; un descenso es un reinicio del contador y cuenta 0.
 */
export function rainIncrements(cumulative: (number | null)[]): (number | null)[] {
  let previous: number | null = null;
  return cumulative.map(value => {
    if (value === null) return null;
    const increment = previous === null ? 0 : Math.max(0, value - previous);
    previous = value;
    return increment;
  });
}

export function dailyRain(cumulative: (number | null)[]): number {
  return rainIncrements(cumulative).reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

export function msToKmh(value: number): number {
  return value * 3.6;
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];

export function compassPoint(degrees: number): string {
  const normalized = ((degrees % 360) + 360) % 360;
  return COMPASS[Math.round(normalized / 45) % 8];
}

export interface MeteoSnapshot {
  time: string;
  temperatura: number | null;
  humedad: number | null;
  rocio: number | null;
  presion: number | null;
  viento: number | null;
  racha: number | null;
  direccion: number | null;
  luz: number | null;
  uv: number | null;
  /** mm desde el primer dato del día hasta este tramo, inclusive. */
  lluviaHoy: number;
}

const SNAPSHOT_SAMPLES = [
  "temperatura", "humedad", "rocio", "presion", "viento", "racha", "direccion", "luz", "uv",
] as const;

/** Valores en el tramo más cercano a `time`, o en el último tramo con datos si `time` es null. */
export function meteoSnapshot(dailyData: Record<string, DailyData>, time: string | null): MeteoSnapshot | null {
  if (!hasMeteo(dailyData)) return null;
  const { timestamps, labels } = meteoTimeline(dailyData);

  let index = time ? nearestLabelIndex(labels, time) : -1;
  if (index < 0) {
    index = timestamps.length - 1;
    while (index > 0 && !meteoEntries(dailyData).some(([, daily]) => numericValue(daily, timestamps[index]) !== null)) {
      index--;
    }
  }

  const slot = timestamps.slice(index, index + 1);
  const snapshot = { time: labels[index], lluviaHoy: dailyRain(meteoSeries(dailyData, "lluvia", timestamps.slice(0, index + 1))) } as MeteoSnapshot;
  for (const sample of SNAPSHOT_SAMPLES) {
    snapshot[sample] = meteoSeries(dailyData, sample, slot)[0];
  }
  return snapshot;
}

/** Marca del eje de luz: lux tal cual por debajo de 1000, "1,5k" hasta 10k, "25k" encima. */
export function formatLuxTick(lux: number): string {
  if (Math.abs(lux) < 1000) return String(Math.round(lux));
  const thousands = lux / 1000;
  const digits = Math.abs(lux) < 10000 ? 1 : 0;
  return `${thousands.toLocaleString("es-ES", { maximumFractionDigits: digits })}k`;
}
