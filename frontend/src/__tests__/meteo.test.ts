import { describe, it, expect } from "vitest";
import type { DailyData } from "../types";
import {
  compassPoint,
  dailyRain,
  formatLuxTick,
  hasMeteo,
  meteoSeries,
  meteoSnapshot,
  meteoTimeline,
  msToKmh,
  rainIncrements,
} from "../meteo";

function series(values: Record<string, number | null>, date = "2026-12-09"): DailyData {
  const intervals: DailyData["intervals"] = {};
  Object.entries(values).forEach(([hhmm, value], i) => {
    const ts = String(1000 + i * 600);
    intervals[ts] = value === null
      ? { iso_time: `${date}T${hhmm}:00`, error: true }
      : { iso_time: `${date}T${hhmm}:00`, value };
  });
  return { date, intervals };
}

function expectClose(actual: (number | null)[], expected: (number | null)[]) {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, i) => {
    if (value === null) expect(actual[i]).toBeNull();
    else expect(actual[i]).toBeCloseTo(value, 6);
  });
}

describe("rainIncrements", () => {
  it("diffs the cumulative counter, skipping gaps and treating resets as zero", () => {
    expectClose(rainIncrements([5, 5.2, 5.2, null, 6, 0.1, 0.3]), [0, 0.2, 0, null, 0.8, 0, 0.2]);
  });

  it("keeps all-null input as nulls", () => {
    expect(rainIncrements([null, null])).toEqual([null, null]);
  });
});

describe("dailyRain", () => {
  it("sums the increments", () => {
    expect(dailyRain([5, 5.2, 5.2, null, 6, 0.1, 0.3])).toBeCloseTo(1.2, 6);
  });

  it("is zero without data", () => {
    expect(dailyRain([])).toBe(0);
  });
});

describe("compassPoint", () => {
  it("maps degrees to 8 Spanish compass points", () => {
    expect(compassPoint(0)).toBe("N");
    expect(compassPoint(44)).toBe("NE");
    expect(compassPoint(120)).toBe("SE");
    expect(compassPoint(270)).toBe("O");
    expect(compassPoint(350)).toBe("N");
  });
});

describe("msToKmh", () => {
  it("converts m/s to km/h", () => {
    expect(msToKmh(10)).toBe(36);
  });
});

describe("hasMeteo", () => {
  it("is false without meteo devices", () => {
    expect(hasMeteo({})).toBe(false);
  });

  it("is false when every meteo interval is an error", () => {
    expect(hasMeteo({ "meteo1-temperatura": series({ "10:00": null, "10:10": null }) })).toBe(false);
  });

  it("is true with at least one value", () => {
    expect(hasMeteo({ "meteo1-temperatura": series({ "10:00": 14 }) })).toBe(true);
  });
});

describe("meteoTimeline / meteoSeries", () => {
  it("aligns values to the union of meteo slots", () => {
    const data = {
      "meteo1-temperatura": series({ "10:00": 14, "10:10": null, "10:20": 15 }),
      goodwe1: series({ "09:00": 100 }),
    };
    const { timestamps, labels } = meteoTimeline(data);
    expect(labels).toEqual(["10:00", "10:10", "10:20"]);
    expect(meteoSeries(data, "temperatura", timestamps)).toEqual([14, null, 15]);
    expect(meteoSeries(data, "humedad", timestamps)).toEqual([null, null, null]);
  });
});

describe("meteoTimeline with missing slots", () => {
  it("fills missing 10-minute slots so charts show a gap", () => {
    const at = (h: number, m: number) => new Date(2026, 11, 9, h, m).getTime() / 1000;
    const data = {
      "meteo1-temperatura": {
        date: "2026-12-09",
        intervals: {
          [String(at(10, 0))]: { iso_time: "2026-12-09T10:00:00", value: 14 },
          [String(at(10, 30))]: { iso_time: "2026-12-09T10:30:00", value: 16 },
        },
      },
    };
    const { timestamps, labels } = meteoTimeline(data);
    expect(labels).toEqual(["10:00", "10:10", "10:20", "10:30"]);
    expect(meteoSeries(data, "temperatura", timestamps)).toEqual([14, null, null, 16]);
  });
});

describe("meteoSnapshot", () => {
  const data = {
    "meteo1-temperatura": series({ "10:00": 14, "10:10": 15.1, "10:20": 16 }),
    "meteo1-lluvia": series({ "10:00": 5, "10:10": 5.4, "10:20": 6 }),
  };

  it("uses the slot nearest to the marker time", () => {
    const snapshot = meteoSnapshot(data, "10:12");
    expect(snapshot?.time).toBe("10:10");
    expect(snapshot?.temperatura).toBe(15.1);
    expect(snapshot?.humedad).toBeNull();
    expect(snapshot?.lluviaHoy).toBeCloseTo(0.4, 6);
  });

  it("uses the last slot without a marker", () => {
    const snapshot = meteoSnapshot(data, null);
    expect(snapshot?.time).toBe("10:20");
    expect(snapshot?.lluviaHoy).toBeCloseTo(1, 6);
  });

  it("is null without meteo data", () => {
    expect(meteoSnapshot({}, null)).toBeNull();
  });
});

describe("formatLuxTick", () => {
  it("keeps low light readable instead of repeating 0k", () => {
    expect([0, 200, 400, 600].map(formatLuxTick)).toEqual(["0", "200", "400", "600"]);
  });

  it("uses one decimal between 1k and 10k and none above", () => {
    expect(formatLuxTick(1500)).toBe("1,5k");
    expect(formatLuxTick(2000)).toBe("2k");
    expect(formatLuxTick(25000)).toBe("25k");
  });
});
