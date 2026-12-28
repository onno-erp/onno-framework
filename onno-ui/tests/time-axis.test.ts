import { afterEach, expect, it } from "vitest";
import { bucketKey, bucketLabel } from "@/lib/aggregate-data";
import { configureTimeAxis, toServerWallTime } from "@/lib/time-axis";
import { resolveRange } from "@/lib/time-range";

afterEach(() => configureTimeAxis(undefined));

it("uses the app clock for both calendar bounds and chart labels", () => {
  const iso = "2026-11-20T09:58:00.000Z";
  const start = Date.parse("2026-11-19T19:00:00Z");
  configureTimeAxis({
    displayZone: () => "Asia/Yekaterinburg",
    rangeBound: (_, end) => start + (end ? 86400000 : 0),
    serverWallTime: () => "2026-11-20T12:58:00",
    bucket: (_, unit) => unit === "minute" ? { key: iso, label: "14:58", iso } : null,
    detailedLabel: value => value,
    bucketEnd: value => new Date(Date.parse(value) + 60000).toISOString(),
  });
  const date = "2026-11-20";
  expect(resolveRange({ kind: "absolute", from: date, to: date })).toEqual({ from: start, to: start + 86400000 });
  expect(bucketKey(iso, "minute")).toEqual({ key: iso, label: "14:58", iso });
  expect(bucketKey(date, "day").iso).toBe(date);
  expect(toServerWallTime(start)).toBe("2026-11-20T12:58:00");
  expect(bucketLabel("plain")).toBe("plain");
});

it("retains default date handling without an app clock", () => {
  const date = "2026-11-20";
  expect(bucketKey("2026-11-20T12:58:00", "minute").label).toBe("12:58");
  expect(resolveRange({ kind: "absolute", from: date, to: date })).toEqual({
    from: Date.parse(date), to: Date.parse(date) + 86400000,
  });
});
