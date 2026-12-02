import { describe, it, expect } from "vitest";
import { productionBreakdownAt } from "../production";

const dailyData = {
  goodwe1: { date: "d", intervals: {
    "1": { iso_time: "2026-11-10T10:00:00", p1: 50, p2: 50 },
    "2": { iso_time: "2026-11-10T10:10:00", p1: 100, p2: 100 },
  } },
  apsystems1: { date: "d", intervals: {
    "1": { iso_time: "2026-11-10T10:00:00", total_w: 10 },
    "2": { iso_time: "2026-11-10T10:10:00", total_w: 20 },
  } },
  apsystems2: { date: "d", intervals: {
    "1": { iso_time: "2026-11-10T10:00:00", total_w: 5 },
    "2": { iso_time: "2026-11-10T10:10:00", error: true },
  } },
  "victron1-fv": { date: "d", intervals: { "2": { iso_time: "2026-11-10T10:10:00", value: 999 } } },
};
const metadata = { devices: [
  { id: "goodwe1", type: "goodwe_sems", label: "GoodWe DNS-5000" },
  { id: "victron1", type: "victron", label: "V" },
  { id: "apsystems1", type: "apsystems", label: "Microinversor APSystems 1" },
  { id: "apsystems2", type: "apsystems", label: "Microinversor APSystems 2" },
] };

describe("productionBreakdownAt", () => {
  it("lists each production device at the nearest slot, in metadata order, with the total", () => {
    expect(productionBreakdownAt(dailyData, metadata, "10:08")).toEqual({
      devices: [
        { id: "goodwe1", label: "GoodWe", watts: 200 },
        { id: "apsystems1", label: "Micro 1", watts: 20 },
        { id: "apsystems2", label: "Micro 2", watts: null },
      ],
      total: 220,
    });
  });

  it("ignores slots too far from the photo time", () => {
    expect(productionBreakdownAt(dailyData, metadata, "11:00")).toBeNull();
  });

  it("returns null without production data", () => {
    expect(productionBreakdownAt({}, metadata, "10:00")).toBeNull();
  });

  it("falls back to device id prefixes without metadata", () => {
    const result = productionBreakdownAt(dailyData, null, "10:00");
    expect(result?.devices.map(d => d.label)).toEqual(["GoodWe", "Micro 1", "Micro 2"]);
    expect(result?.total).toBe(115);
  });
});
