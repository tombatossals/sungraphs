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
import {
  compassPoint,
  hasMeteo,
  meteoSeries,
  meteoSnapshot,
  meteoTimeline,
  msToKmh,
  rainIncrements,
} from "../meteo";

ChartJS.register(BarElement, CategoryScale, Legend, LinearScale, LineElement, PointElement, Tooltip, timeMarkerPlugin);

interface Props {
  dailyData: Record<string, DailyData>;
  markerTime?: string | null;
}

function readCssVar(name: string, fallback: string) {
  if (typeof window === "undefined") return fallback;
  const value = window.getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function formatNumber(value: number | null, digits: number, unit: string) {
  if (value === null) return "—";
  return `${value.toLocaleString("es-ES", { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${unit}`;
}

function toKmh(values: (number | null)[]) {
  return values.map(value => (value === null ? null : msToKmh(value)));
}

function createOptions(unit: string, digits: number, markerIndex: number, footer?: (index: number) => string) {
  const base = createLineChartOptions();
  const textColor = readCssVar("--chart-text", "#647081");
  const options: ChartOptions<"line"> = {
    ...base,
    plugins: {
      ...base.plugins,
      cameraTimeMarker: { index: markerIndex, color: textColor },
      legend: {
        ...base.plugins?.legend,
        position: "top",
        align: "start",
        labels: { color: textColor, usePointStyle: true, boxWidth: 9, boxHeight: 9, padding: 14, font: { size: 11 } },
      },
      tooltip: {
        ...base.plugins?.tooltip,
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
        ticks: { color: textColor, maxRotation: 0, autoSkip: true, maxTicksLimit: 8, padding: 8, font: { size: 10 } },
        grid: { display: false },
      },
      y: {
        ...(base.scales?.y ?? {}),
        ticks: { color: textColor, padding: 8, font: { size: 10 }, callback: value => `${value} ${unit}` },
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
      <div className="mt-1" style={{ height: "9rem" }}>{children}</div>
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

export default function MeteoPanel({ dailyData, markerTime = null }: Props) {
  if (!hasMeteo(dailyData)) return null;

  const { timestamps, labels } = meteoTimeline(dailyData);
  const markerIndex = markerTime ? nearestLabelIndex(labels, markerTime) : -1;
  const snapshot = meteoSnapshot(dailyData, markerTime);
  const direction = meteoSeries(dailyData, "direccion", timestamps);
  const directionFooter = (index: number) => {
    const degrees = direction[index];
    return degrees === null ? "" : `Dirección: ${compassPoint(degrees)} (${Math.round(degrees)}°)`;
  };

  const temperatureData = {
    labels,
    datasets: [
      lineDataset("Temperatura", meteoSeries(dailyData, "temperatura", timestamps), "#ef6f4e"),
      lineDataset("Punto de rocío", meteoSeries(dailyData, "rocio", timestamps), "#4f8ff7", true),
    ],
  };
  const windData = {
    labels,
    datasets: [
      lineDataset("Viento medio", toKmh(meteoSeries(dailyData, "viento", timestamps)), "#59b79d"),
      lineDataset("Racha máxima", toKmh(meteoSeries(dailyData, "racha", timestamps)), "#8b6fe8", true),
    ],
  };
  const rainData = {
    labels,
    datasets: [{
      label: "Lluvia por tramo",
      data: rainIncrements(meteoSeries(dailyData, "lluvia", timestamps)),
      backgroundColor: "#4f8ff7",
      borderRadius: 2,
    }],
  };

  const windText = snapshot?.viento == null
    ? "—"
    : `${formatNumber(msToKmh(snapshot.viento), 0, "km/h")}${snapshot.direccion == null ? "" : ` ${compassPoint(snapshot.direccion)}`}`;

  return (
    <div className="flex flex-col gap-y-2 rounded border border-[color:var(--border)] bg-[color:var(--panel-muted)] p-3">
      <h2 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-soft)" }}>
        Meteo{snapshot ? ` · ${snapshot.time}` : ""}
      </h2>
      {snapshot && (
        <div className="grid w-full grid-cols-3 gap-2 sm:grid-cols-6">
          <Stat label="Temperatura" value={formatNumber(snapshot.temperatura, 1, "°C")} />
          <Stat label="Humedad" value={formatNumber(snapshot.humedad, 0, "%")} />
          <Stat label="Viento" value={windText} />
          <Stat label="Racha" value={snapshot.racha == null ? "—" : formatNumber(msToKmh(snapshot.racha), 0, "km/h")} />
          <Stat label="Lluvia hoy" value={formatNumber(snapshot.lluviaHoy, 1, "mm")} />
          <Stat label="Presión" value={formatNumber(snapshot.presion, 0, "hPa")} />
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <ChartCard title="Temperatura">
          <Line data={temperatureData} options={createOptions("°C", 1, markerIndex)} />
        </ChartCard>
        <ChartCard title="Viento">
          <Line data={windData} options={createOptions("km/h", 0, markerIndex, directionFooter)} />
        </ChartCard>
        <ChartCard title="Lluvia">
          <Bar
            data={rainData}
            options={createOptions("mm", 1, markerIndex) as unknown as ChartOptions<"bar">}
          />
        </ChartCard>
      </div>
    </div>
  );
}
