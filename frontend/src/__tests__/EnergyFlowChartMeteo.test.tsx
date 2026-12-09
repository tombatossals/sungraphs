import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { DailyData } from "../types";

interface LineProps {
  data: { labels: string[]; datasets: Array<{ label: string; yAxisID?: string }> };
  options: { scales?: Record<string, { position?: string }> };
}

const lineProps: LineProps[] = [];
vi.mock("react-chartjs-2", () => ({
  Line: (props: LineProps) => {
    lineProps.push(props);
    return null;
  },
}));

import EnergyFlowChart from "../components/EnergyFlowChart";

function series(values: Record<string, number>, key: "value" | "total_w" = "value"): DailyData {
  const intervals: DailyData["intervals"] = {};
  for (const [hhmm, value] of Object.entries(values)) {
    const [h, m] = hhmm.split(":").map(Number);
    intervals[String(h * 3600 + m * 60)] = { iso_time: `2026-12-09T${hhmm}:00`, [key]: value };
  }
  return { date: "2026-12-09", intervals };
}

const production = series({ "10:00": 100, "10:10": 200 }, "total_w");
const consumption = series({ "10:00": 300, "10:10": 400 });

afterEach(() => {
  cleanup();
  lineProps.length = 0;
});

describe("meteo overlays on the production chart", () => {
  it("adds temperature and light on secondary axes", () => {
    render(<EnergyFlowChart
      dailyData={{
        goodwe1: production,
        "meteo1-temperatura": series({ "10:00": 14, "10:10": 15 }),
        "meteo1-luz": series({ "10:00": 20000, "10:10": 30000 }),
      }}
      metadata={null}
    />);
    const [productionChart] = lineProps;
    const axes = productionChart.data.datasets.map(dataset => dataset.yAxisID).filter(Boolean);
    expect(axes).toEqual(["yTemp", "yLux"]);
    expect(productionChart.options.scales?.yTemp?.position).toBe("right");
    expect(productionChart.options.scales?.yLux?.position).toBe("right");
  });

  it("overlays do not extend the x axis", () => {
    render(<EnergyFlowChart
      dailyData={{
        goodwe1: production,
        "meteo1-temperatura": series({ "10:00": 14, "10:10": 15, "23:00": 9 }),
      }}
      metadata={null}
    />);
    expect(lineProps[0].data.labels).toEqual(["10:00", "10:10"]);
  });

  it("no meteo, no overlays", () => {
    render(<EnergyFlowChart dailyData={{ goodwe1: production }} metadata={null} />);
    expect(lineProps[0].data.datasets.some(dataset => dataset.yAxisID)).toBe(false);
    expect(lineProps[0].options.scales?.yTemp).toBeUndefined();
    expect(lineProps[0].options.scales?.yLux).toBeUndefined();
  });

  it("consumption chart has no overlays", () => {
    render(<EnergyFlowChart
      dailyData={{
        goodwe1: production,
        "victron1-consumo": consumption,
        "meteo1-temperatura": series({ "10:00": 14, "10:10": 15 }),
      }}
      metadata={null}
    />);
    expect(lineProps).toHaveLength(2);
    expect(lineProps[1].data.datasets.some(dataset => dataset.yAxisID)).toBe(false);
  });
});
