import { Bar, Line } from "react-chartjs-2";
import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  type ChartOptions,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from "chart.js";
import type { DailyData } from "../types";
import { createLineChartOptions } from "./chartTheme";
import { nearestLabelIndex, timeMarkerPlugin } from "./chartMarker";
import { useState } from "react";
import {
  chunkSizes,
  compassPoint,
  daySlots,
  groupSeries,
  hasMeteo,
  lastDays,
  meteoSeries,
  meteoSnapshot,
  meteoTimeline,
  msToKmh,
  rainIncrements,
  slotTime,
} from "../meteo";
import { useMeteoWeek, WEEK_DAYS } from "../useMeteoWeek";

ChartJS.register(BarElement, CategoryScale, Legend, LinearScale, LineElement, PointElement, Tooltip, timeMarkerPlugin);

type View = "day" | "week";

interface Props {
  dailyData: Record<string, DailyData>;
  /** Día seleccionado ("YYYY-MM-DD"); fija el eje de 24 h y el final de la semana. */
  date?: string;
  markerTime?: string | null;
}

/** La tarjeta es siempre gris oscuro (en tema claro y oscuro): colores fijos para las gráficas. */
const CARD_TEXT = "#aab3bd";
const CARD_GRID = "rgba(255, 255, 255, 0.07)";
const TOOLTIP = { backgroundColor: "#1c1f25", titleColor: "#eef1f4", bodyColor: "#dfe4e9", borderColor: "#474d57" };

function formatNumber(value: number | null, digits: number, unit: string) {
  if (value === null) return "—";
  return `${value.toLocaleString("es-ES", { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${unit}`;
}

function toKmh(values: (number | null)[]) {
  return values.map(value => (value === null ? null : msToKmh(value)));
}

function dayName(date: string, weekday: "short" | "narrow" = "short") {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("es-ES", { weekday, day: "numeric" });
}

interface AxisOptions {
  unit: string;
  digits: number;
  markerIndex: number;
  footer?: (index: number) => string;
  /** Texto de la marca del eje X para el índice dado; null la oculta. Sin él, salto automático. */
  tick?: (index: number) => string | null;
}

function createOptions({ unit, digits, markerIndex, footer, tick }: AxisOptions) {
  const base = createLineChartOptions();
  const options: ChartOptions<"line"> = {
    ...base,
    plugins: {
      ...base.plugins,
      cameraTimeMarker: { index: markerIndex, color: CARD_TEXT },
      legend: {
        ...base.plugins?.legend,
        position: "top",
        align: "start",
        labels: { color: CARD_TEXT, usePointStyle: true, boxWidth: 9, boxHeight: 9, padding: 14, font: { size: 11 } },
      },
      tooltip: {
        ...base.plugins?.tooltip,
        ...TOOLTIP,
        callbacks: {
          label(ctx) {
            return ` ${ctx.dataset.label}: ${formatNumber(ctx.parsed.y as number | null, digits, unit)}`;
          },
          footer(items) {
            return footer && items[0] ? footer(items[0].dataIndex) : "";
          },
        },
      },
    },
    scales: {
      x: {
        ...(base.scales?.x ?? {}),
        ticks: tick
          ? { color: CARD_TEXT, maxRotation: 0, autoSkip: false, padding: 8, font: { size: 10 }, callback: (_value, index) => tick(index) }
          : { color: CARD_TEXT, maxRotation: 0, autoSkip: true, maxTicksLimit: 8, padding: 8, font: { size: 10 } },
        grid: { display: false },
      },
      y: {
        ...(base.scales?.y ?? {}),
        grid: { color: CARD_GRID },
        ticks: { color: CARD_TEXT, padding: 8, font: { size: 10 }, callback: value => `${value} ${unit}` },
      },
    },
  };
  return options;
}

function lineDataset(label: string, data: (number | null)[], color: string, dashed = false) {
  return {
    label,
    data,
    borderColor: color,
    backgroundColor: `${color}18`,
    borderDash: dashed ? [5, 4] : undefined,
    tension: 0.28,
    pointRadius: 0,
    pointHitRadius: 8,
    borderWidth: 2,
    spanGaps: false,
  };
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <h3 className="text-xs font-semibold" style={{ color: "var(--text-h)" }}>{title}</h3>
      <div className="mt-1" style={{ height: "10rem" }}>{children}</div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex w-full flex-col rounded bg-[color:var(--panel)] px-2 py-1.5">
      <span className="text-[10px] uppercase tracking-wider" style={{ color: "var(--text-soft)" }}>{label}</span>
      <span className="text-sm font-semibold" style={{ color: "var(--text-h)" }}>{value}</span>
    </div>
  );
}

function ViewToggle({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  const options: Array<[View, string]> = [["day", "Día"], ["week", "Semana"]];
  return (
    <div className="flex rounded bg-[color:var(--panel)] p-0.5" role="group" aria-label="Periodo">
      {options.map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          onClick={() => onChange(value)}
          className={`rounded px-2.5 py-0.5 text-xs font-semibold transition-colors ${
            view === value ? "bg-[#5a616c] text-white" : "text-[color:var(--text-soft)] hover:text-[color:var(--text-h)]"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

interface ChartSet {
  title: string;
  stats: Array<[string, string]>;
  temperature: { labels: string[]; datasets: ReturnType<typeof lineDataset>[] };
  wind: { labels: string[]; datasets: ReturnType<typeof lineDataset>[] };
  rain: { labels: string[]; data: (number | null)[]; label: string };
  lineMarker: number;
  rainMarker: number;
  lineTick?: (index: number) => string | null;
  directionFooter?: (index: number) => string;
}

function dayCharts(dailyData: Record<string, DailyData>, date: string | undefined, markerTime: string | null): ChartSet {
  // Eje fijo de 00:00 a 23:50: el día se ve entero aunque los datos empiecen tarde o aún no hayan llegado.
  const timestamps = date ? daySlots(date) : meteoTimeline(dailyData).timestamps;
  const labels = timestamps.map(slotTime);
  const markerIndex = markerTime ? nearestLabelIndex(labels, markerTime) : -1;
  const snapshot = meteoSnapshot(dailyData, markerTime);
  const direction = meteoSeries(dailyData, "direccion", timestamps);
  const hours = chunkSizes(timestamps.length, 6);

  const windText = snapshot?.viento == null
    ? "—"
    : `${formatNumber(msToKmh(snapshot.viento), 0, "km/h")}${snapshot.direccion == null ? "" : ` ${compassPoint(snapshot.direccion)}`}`;

  return {
    title: snapshot ? snapshot.time : "",
    stats: snapshot
      ? [
          ["Temperatura", formatNumber(snapshot.temperatura, 1, "°C")],
          ["Humedad", formatNumber(snapshot.humedad, 0, "%")],
          ["Viento", windText],
          ["Racha", snapshot.racha == null ? "—" : formatNumber(msToKmh(snapshot.racha), 0, "km/h")],
          ["Lluvia hoy", formatNumber(snapshot.lluviaHoy, 1, "mm")],
          ["Presión", formatNumber(snapshot.presion, 0, "hPa")],
        ]
      : [],
    temperature: {
      labels,
      datasets: [
        lineDataset("Temperatura", meteoSeries(dailyData, "temperatura", timestamps), "#ff8a65"),
        lineDataset("Punto de rocío", meteoSeries(dailyData, "rocio", timestamps), "#64a8ff", true),
      ],
    },
    wind: {
      labels,
      datasets: [
        lineDataset("Viento medio", toKmh(meteoSeries(dailyData, "viento", timestamps)), "#5fd3b0"),
        lineDataset("Racha máxima", toKmh(meteoSeries(dailyData, "racha", timestamps)), "#a993ff", true),
      ],
    },
    rain: {
      label: "Lluvia por hora",
      labels: hours.map((_, i) => labels[i * 6]),
      data: groupSeries(rainIncrements(meteoSeries(dailyData, "lluvia", timestamps)), hours, "sum"),
    },
    lineMarker: markerIndex,
    rainMarker: markerIndex < 0 ? -1 : Math.floor(markerIndex / 6),
    // Con eje de 24 h, una marca cada 4 horas para que no se amontonen.
    lineTick: date ? index => (index % 24 === 0 ? labels[index] : null) : undefined,
    directionFooter: index => {
      const degrees = direction[index];
      return degrees === null ? "" : `Dirección: ${compassPoint(degrees)} (${Math.round(degrees)}°)`;
    },
  };
}

function weekCharts(weekData: Record<string, DailyData>, date: string): ChartSet {
  const days = lastDays(date, WEEK_DAYS);
  const slotsByDay = days.map(daySlots);
  const timestamps = slotsByDay.flat();
  const daySizes = slotsByDay.map(slots => slots.length);
  // Medias (o máximos) por hora: 168 puntos legibles en vez de 1008 tramos de 10 min.
  const hourSizes = daySizes.flatMap(size => chunkSizes(size, 6));
  const hourStarts: string[] = [];
  const hourLabels: string[] = [];
  const hourDays: string[] = [];
  slotsByDay.forEach((slots, d) => chunkSizes(slots.length, 6).forEach((_, i) => {
    hourStarts.push(slots[i * 6]);
    hourDays.push(days[d]);
    hourLabels.push(`${dayName(days[d])} · ${slotTime(slots[i * 6])}`);
  }));
  const hourly = (sample: string, mode: "mean" | "max") =>
    groupSeries(meteoSeries(weekData, sample, timestamps), hourSizes, mode);

  const temperature = meteoSeries(weekData, "temperatura", timestamps);
  const present = (values: (number | null)[]) => values.filter((value): value is number => value !== null);
  const temps = present(temperature);
  const gusts = present(meteoSeries(weekData, "racha", timestamps));
  const winds = present(meteoSeries(weekData, "viento", timestamps));
  const humidity = present(meteoSeries(weekData, "humedad", timestamps));
  const rainByDay = groupSeries(rainIncrements(meteoSeries(weekData, "lluvia", timestamps)), daySizes, "sum");
  const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

  return {
    title: `${dayName(days[0])} – ${dayName(days[days.length - 1])}`,
    stats: [
      ["Máxima", formatNumber(temps.length ? Math.max(...temps) : null, 1, "°C")],
      ["Mínima", formatNumber(temps.length ? Math.min(...temps) : null, 1, "°C")],
      ["Humedad media", formatNumber(mean(humidity), 0, "%")],
      ["Viento medio", formatNumber(winds.length ? msToKmh(mean(winds)!) : null, 0, "km/h")],
      ["Racha máx.", formatNumber(gusts.length ? msToKmh(Math.max(...gusts)) : null, 0, "km/h")],
      ["Lluvia 7 días", formatNumber(rainByDay.reduce<number>((sum, value) => sum + (value ?? 0), 0), 1, "mm")],
    ],
    temperature: {
      labels: hourLabels,
      datasets: [
        lineDataset("Temperatura", hourly("temperatura", "mean"), "#ff8a65"),
        lineDataset("Punto de rocío", hourly("rocio", "mean"), "#64a8ff", true),
      ],
    },
    wind: {
      labels: hourLabels,
      datasets: [
        lineDataset("Viento medio", toKmh(hourly("viento", "mean")), "#5fd3b0"),
        lineDataset("Racha máxima", toKmh(hourly("racha", "max")), "#a993ff", true),
      ],
    },
    rain: { label: "Lluvia por día", labels: days.map(day => dayName(day)), data: rainByDay },
    lineMarker: -1,
    rainMarker: -1,
    // Una marca por día, a medianoche.
    lineTick: index => (slotTime(hourStarts[index]) === "00:00" ? dayName(hourDays[index], "narrow") : null),
  };
}

export default function MeteoPanel({ dailyData, date, markerTime = null }: Props) {
  const [view, setView] = useState<View>("day");
  const week = useMeteoWeek(date ?? "", view === "week" && Boolean(date));

  if (!hasMeteo(dailyData)) return null;

  const charts = view === "week" && date && week.data ? weekCharts(week.data, date) : dayCharts(dailyData, date, markerTime);

  return (
    <div className="meteo-card flex flex-col gap-y-2 rounded border p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-soft)" }}>
          Meteo{charts.title ? ` · ${charts.title}` : ""}
          {view === "week" && week.loading && <span className="ml-2 normal-case tracking-normal">cargando semana…</span>}
        </h2>
        {date && <ViewToggle view={view} onChange={setView} />}
      </div>
      {charts.stats.length > 0 && (
        <div className="grid w-full grid-cols-3 gap-2 sm:grid-cols-6">
          {charts.stats.map(([label, value]) => <Stat key={label} label={label} value={value} />)}
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <ChartCard title="Temperatura">
          <Line
            data={charts.temperature}
            options={createOptions({ unit: "°C", digits: 1, markerIndex: charts.lineMarker, tick: charts.lineTick })}
          />
        </ChartCard>
        <ChartCard title="Viento">
          <Line
            data={charts.wind}
            options={createOptions({
              unit: "km/h", digits: 0, markerIndex: charts.lineMarker, footer: charts.directionFooter, tick: charts.lineTick,
            })}
          />
        </ChartCard>
        <ChartCard title={charts.rain.label}>
          <Bar
            data={{
              labels: charts.rain.labels,
              datasets: [{ label: charts.rain.label, data: charts.rain.data, backgroundColor: "#64a8ff", borderRadius: 2 }],
            }}
            options={createOptions({ unit: "mm", digits: 1, markerIndex: charts.rainMarker }) as unknown as ChartOptions<"bar">}
          />
        </ChartCard>
      </div>
    </div>
  );
}
