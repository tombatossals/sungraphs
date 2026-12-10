import { useEffect, useState } from "react";
import type { DailyData } from "./types";
import { lastDays, mergeMeteoDays, METEO_DEVICE } from "./meteo";

/** Samples que necesita la vista semanal; cada uno es un fichero pequeño por día. */
export const WEEK_SAMPLES = ["temperatura", "rocio", "humedad", "viento", "racha", "direccion", "lluvia"] as const;
export const WEEK_DAYS = 7;

async function fetchSample(sample: string, date: string, signal: AbortSignal): Promise<[string, DailyData] | null> {
  try {
    const response = await fetch(`/data/${METEO_DEVICE}-${sample}-${date}.json`, { signal });
    if (!response.ok) return null;
    return [`${METEO_DEVICE}-${sample}`, (await response.json()) as DailyData];
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    return null;
  }
}

/**
 * Datos meteo de los 7 días que terminan en `date`, unidos por sample.
 * Los días sin fichero (antes de instalar la estación) simplemente no aportan datos.
 */
export function useMeteoWeek(date: string, enabled: boolean) {
  const [state, setState] = useState<{ key: string; data: Record<string, DailyData> } | null>(null);

  useEffect(() => {
    if (!enabled || !date) return;
    const controller = new AbortController();
    const requests = lastDays(date, WEEK_DAYS).map(day =>
      Promise.all(WEEK_SAMPLES.map(sample => fetchSample(sample, day, controller.signal)))
        .then(entries => Object.fromEntries(entries.filter(entry => entry !== null))),
    );
    Promise.all(requests)
      .then(days => setState({ key: date, data: mergeMeteoDays(days) }))
      .catch(err => {
        if (err.name !== "AbortError") setState({ key: date, data: {} });
      });
    return () => controller.abort();
  }, [date, enabled]);

  const ready = state?.key === date;
  return { data: ready ? state.data : null, loading: enabled && !ready };
}
