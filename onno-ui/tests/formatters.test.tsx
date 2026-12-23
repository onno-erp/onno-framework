import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createFormatters } from "@/lib/format";
import { useFormatters } from "@/hooks/use-formatters";
import { MessagesProvider } from "@/providers/messages-provider";
import { ImagePicker } from "@/components/fields/image-picker";
import { DEFAULT_MESSAGES, makeTranslate } from "@/lib/messages";
import { setMessagesOutsideReact } from "@/lib/messages-outside-react";

const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@/components/ui/toast", () => ({ toast }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  setMessagesOutsideReact(makeTranslate(DEFAULT_MESSAGES), undefined);
});

const now = new Date("2026-12-02T12:00:00Z").getTime();

describe("locale-bound formatters", () => {
  it("formats relative time in the app language, including future dates", () => {
    const ru = createFormatters("ru-RU");
    const en = createFormatters("en-US");
    expect(ru.relativeTime("2026-12-02T11:55:00Z", { now })).toBe("5 мин. назад");
    expect(en.relativeTime("2026-12-02T11:55:00Z", { now })).toBe("5 min. ago");
    expect(ru.relativeTime("2026-12-02T12:05:00Z", { now })).toBe("через 5 мин.");
    expect(en.relativeTime("2026-12-02T12:00:00Z", { now })).toBe("now");
  });

  it("uses an absolute localized date for old comments and tolerates missing or invalid values", () => {
    const ru = createFormatters("ru-RU");
    expect(ru.relativeTime("2026-11-01", { now, absoluteAfterDays: 7 })).toBe("1 нояб. 2026 г.");
    for (const value of [undefined, null, "", "bad date"]) expect(ru.relativeTime(value, { now })).toBe("");
    expect(ru.date("bad date", { month: "long" })).toBe("");
    expect(ru.date("2026-12-02", { month: "long", day: "numeric" })).toBe("2 декабря");
  });

  it("keeps explicit number locale overrides", () => {
    const ru = createFormatters("ru-RU");
    expect(ru.number(1234.5).replace(/\s/g, " ")).toBe("1 234,50");
    expect(ru.number(1234.5, { locale: "en-US" })).toBe("1,234.50");
    expect(ru.compact(1200, { locale: "en-US" })).toBe("1.2K");
  });

  it("preserves local dates, parses offsets and rejects impossible dates", () => {
    const { date, dateRange } = createFormatters("en-US");
    const day = { month: "long", day: "numeric" } as const;

    expect(date(" 2024-02-29 ", day)).toBe("February 29");
    expect(date("2023-02-29", day)).toBe("");
    expect(date(new Date(NaN), day)).toBe("");
    expect(date(null, day)).toBe("");
    expect(date("2026-03-01 01:00:00+03:00", { ...day, timeZone: "UTC" })).toBe("February 28");

    const start = new Date(2026, 2, 1);
    const end = new Date(2026, 2, 2);
    expect(dateRange(start, start, day)).toBe("March 1");
    expect(dateRange(end, start, day)).toBe("");
    expect(dateRange(new Date(NaN), end, day)).toBe("");
  });

  it("does not round up across a relative-time or absolute-date boundary", () => {
    const { relativeTime } = createFormatters("en-US");
    for (const direction of [-1, 1]) {
      const elapsed = (ms: number) => new Date(now + direction * ms).toISOString();
      const formatter = new Intl.RelativeTimeFormat("en-US", { numeric: "auto", style: "short" });
      expect(relativeTime(elapsed(500), { now })).toBe("now");
      expect(relativeTime(elapsed(59_999), { now })).toBe(formatter.format(direction * 59, "second"));
      expect(relativeTime(elapsed(60_000), { now })).toBe(formatter.format(direction, "minute"));
      expect(relativeTime(elapsed(86_399_999), { now, absoluteAfterDays: 1 }))
        .toBe(formatter.format(direction * 23, "hour"));
      expect(relativeTime(elapsed(86_400_000), { now, absoluteAfterDays: 1 }))
        .toBe(new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric" })
          .format(now + direction * 86_400_000));
    }
    expect(relativeTime(new Date(now).toISOString(), { now: NaN })).toBe("");
  });

  it("handles regional locale tags, currency and malformed locale configuration", () => {
    const fr = createFormatters(" fr_CA ");
    expect(fr.locale).toBe("fr-CA");
    expect(fr.date("2026-08-01", { month: "long" })).toBe("août");
    expect(fr.number(1234.5, { currency: "CAD" }))
      .toBe(new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" }).format(1234.5));
    expect(fr.number(1234.5, { currency: "invalid" })).toBe(fr.number(1234.5));
    expect(fr.number(1234.5, { currency: "CAD", unit: "kg", locale: "@@" })).toBe(fr.number(1234.5) + " kg");
    expect(createFormatters("@@").number(1234.5)).toBe(createFormatters().number(1234.5));
  });

  it("updates rendered formats when config supplies the application locale", async () => {
    let resolveConfig!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { resolveConfig = resolve; })));
    function Sample() {
      const { date, relativeTime } = useFormatters();
      return <div>{date("2026-12-02", { month: "long", day: "numeric" })} · {relativeTime("2026-12-02T11:55:00Z", { now })}</div>;
    }
    render(<MessagesProvider><Sample /></MessagesProvider>);
    resolveConfig(new Response(JSON.stringify({ locale: "ru_RU" })));
    expect(await screen.findByText("2 декабря · 5 мин. назад")).toBeTruthy();
  });

  it("uses deployment message overrides in upload validation", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      locale: "ru-RU", messages: { "upload.image": "Выберите изображение", "upload.notImage": "Изображение требуется: {name}" },
    }))));
    function Locale() {
      const { locale } = useFormatters();
      return <span>{locale}</span>;
    }
    const { container } = render(<MessagesProvider><Locale /><ImagePicker owner={{ kind: "catalogs", name: "products", id: "1" }} onChange={vi.fn()} /></MessagesProvider>);
    // Wait for config to reach the provider before invoking the event handler.
    expect(await screen.findByText("ru-RU")).toBeTruthy();
    expect(screen.getByText("Выберите изображение")).toBeTruthy();
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(["text"], "notes.txt", { type: "text/plain" })] },
    });
    expect(toast.error).toHaveBeenCalledWith("Изображение требуется: notes.txt");
  });
});
