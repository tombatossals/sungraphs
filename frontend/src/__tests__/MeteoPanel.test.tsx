import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { DailyData } from "../types";

interface ChartProps {
  data: { datasets: Array<{ label: string; data: Array<number | null> }> };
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
});

describe("MeteoPanel", () => {
  it("renders nothing without meteo data", () => {
    const { container } = render(<MeteoPanel dailyData={{}} />);
    expect(container.firstChild).toBeNull();
  });

  it("header shows values at marker time", () => {
    const { container } = render(<MeteoPanel dailyData={dailyData} markerTime="10:11" />);
    expect(container.textContent).toContain("15,1");
  });

  it("passes marker index to every chart", () => {
    render(<MeteoPanel dailyData={dailyData} markerTime="10:11" />);
    expect(chartProps).toHaveLength(3);
    for (const props of chartProps) {
      expect(props.options.plugins?.cameraTimeMarker?.index).toBe(1);
    }
  });

  it("wind is shown in km/h", () => {
    render(<MeteoPanel dailyData={dailyData} />);
    const wind = chartProps.flatMap(props => props.data.datasets).find(dataset => dataset.label === "Viento medio");
    expect(wind?.data[0]).toBeCloseTo(36, 6);
  });
});
