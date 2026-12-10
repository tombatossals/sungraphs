import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { daySlots } from "../meteo";
import type { DailyData } from "../types";

interface ChartProps {
  data: { labels: string[]; datasets: Array<{ label: string; data: Array<number | null> }> };
  options: { plugins?: { cameraTimeMarker?: { index: number } } };
}

const chartProps: ChartProps[] = [];
vi.mock("react-chartjs-2", () => ({
  Line: (props: ChartProps) => {
    chartProps.push(props);
    return null;
  },
  Bar: (props: ChartProps) => {
    chartProps.push(props);
    return null;
  },
}));

import MeteoPanel from "../components/MeteoPanel";

function series(values: Record<string, number>): DailyData {
  const intervals: DailyData["intervals"] = {};
  Object.entries(values).forEach(([hhmm, value], i) => {
    intervals[String(1000 + i * 600)] = { iso_time: `2026-12-09T${hhmm}:00`, value };
  });
  return { date: "2026-12-09", intervals };
}

const dailyData = {
  "meteo1-temperatura": series({ "10:00": 14.0, "10:10": 15.1 }),
  "meteo1-viento": series({ "10:00": 10, "10:10": 5 }),
  "meteo1-lluvia": series({ "10:00": 378.1, "10:10": 378.3 }),
};

afterEach(() => {
  cleanup();
  chartProps.length = 0;
  vi.unstubAllGlobals();
});

/** Serie con epoch reales del día local, para las vistas con eje fijo. */
function daySeries(date: string, values: Record<number, number>): DailyData {
  const slots = daySlots(date);
  const intervals: DailyData["intervals"] = {};
  for (const [index, value] of Object.entries(values)) {
    intervals[slots[Number(index)]] = { iso_time: `${date}T00:00:00`, value };
  }
  return { date, intervals };
}

describe("MeteoPanel", () => {
  it("renders nothing without meteo data", () => {
    const { container } = render(<MeteoPanel dailyData={{}} />);
    expect(container.firstChild).toBeNull();
  });

  it("header shows values at marker time", () => {
    const { container } = render(<MeteoPanel dailyData={dailyData} markerTime="10:11" />);
    expect(container.textContent).toContain("15,1");
  });

  it("passes marker index to every chart (rain is hourly)", () => {
    render(<MeteoPanel dailyData={dailyData} markerTime="10:11" />);
    expect(chartProps).toHaveLength(3);
    const [temperature, wind, rain] = chartProps;
    expect(temperature.options.plugins?.cameraTimeMarker?.index).toBe(1);
    expect(wind.options.plugins?.cameraTimeMarker?.index).toBe(1);
    expect(rain.options.plugins?.cameraTimeMarker?.index).toBe(0);
  });

  it("day view spans the whole day when a date is given", () => {
    const data = { "meteo1-temperatura": daySeries("2026-12-09", { 106: 13.9 }) };
    render(<MeteoPanel dailyData={data} date="2026-12-09" markerTime="17:40" />);
    const [temperature, , rain] = chartProps;
    expect(temperature.data.labels).toHaveLength(144);
    expect(temperature.data.labels[0]).toBe("00:00");
    expect(temperature.data.datasets[0].data[106]).toBe(13.9);
    expect(temperature.options.plugins?.cameraTimeMarker?.index).toBe(106);
    expect(rain.data.labels).toHaveLength(24);
  });

  it("week view loads seven days and shows daily rain", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const match = /meteo1-(\w+)-(\d{4}-\d{2}-\d{2})\.json$/.exec(url);
      if (!match || match[2] < "2026-12-08") return { ok: false, json: async () => ({}) };
      const [, sample, day] = match;
      const values: Record<string, Record<number, number>> = {
        temperatura: { 0: 10, 72: day === "2026-12-09" ? 18 : 12 },
        lluvia: day === "2026-12-08" ? { 0: 100, 10: 102 } : { 0: 102, 10: 105.5 },
      };
      return { ok: true, json: async () => daySeries(day, values[sample] ?? {}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    const data = { "meteo1-temperatura": daySeries("2026-12-09", { 0: 10 }) };
    render(<MeteoPanel dailyData={data} date="2026-12-09" />);

    chartProps.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Semana" }));
    await waitFor(() => expect(screen.getByText("Lluvia 7 días")).toBeTruthy());

    expect(fetchMock).toHaveBeenCalledWith("/data/meteo1-temperatura-2026-12-03.json", expect.anything());
    const [temperature, , rain] = chartProps.slice(-3);
    expect(temperature.data.labels).toHaveLength(7 * 24);
    expect(rain.data.labels).toHaveLength(7);
    expect(rain.data.datasets[0].data.slice(-2)).toEqual([2, 3.5]);
    expect(document.body.textContent).toContain("18,0 °C");
    expect(document.body.textContent).toContain("5,5 mm");
  });

  it("wind is shown in km/h", () => {
    render(<MeteoPanel dailyData={dailyData} />);
    const wind = chartProps.flatMap(props => props.data.datasets).find(dataset => dataset.label === "Viento medio");
    expect(wind?.data[0]).toBeCloseTo(36, 6);
  });
});
