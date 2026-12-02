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

  it("updates rendered formats when config supplies the application locale", async () => {
    let resolveConfig!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { resolveConfig = resolve; })));
    function Sample() {
      const { date, relativeTime } = useFormatters();
      return <div>{date("2026-12-02", { month: "long", day: "numeric" })} · {relativeTime("2026-12-02T11:55:00Z", { now })}</div>;
    }
    render(<MessagesProvider><Sample /></MessagesProvider>);
    resolveConfig(new Response(JSON.stringify({ locale: "ru-RU" })));
    expect(await screen.findByText("2 декабря · 5 мин. назад")).toBeTruthy();
  });

  it("uses deployment message overrides in upload validation", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      locale: "ru-RU", messages: { "upload.notImage": "Изображение требуется: {name}" },
    }))));
    function Locale() {
      const { locale } = useFormatters();
      return <span>{locale}</span>;
    }
    const { container } = render(<MessagesProvider><Locale /><ImagePicker onChange={vi.fn()} /></MessagesProvider>);
    // Wait for config to reach the provider before invoking the event handler.
    expect(await screen.findByText("ru-RU")).toBeTruthy();
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(["text"], "notes.txt", { type: "text/plain" })] },
    });
    expect(toast.error).toHaveBeenCalledWith("Изображение требуется: notes.txt");
  });
});
