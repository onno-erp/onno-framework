import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Calendar } from "@/components/widgets/calendar";
import { MessagesProvider } from "@/providers/messages-provider";

// jsdom lacks scrollTo. The real FullCalendar must run so option updates can emit datesSet.
const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalScrollTo) Object.defineProperty(HTMLElement.prototype, "scrollTo", originalScrollTo);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
  localStorage.removeItem("onno.calendar.calendar.view");
});

it.each([
  { locale: "en", today: "Today in the calendar", week: "Week" },
  { locale: "ru", today: "Сегодня", week: "Неделя" },
])("renders the month and week grids after loading locale $locale", async ({ locale, today, week }) => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { value: vi.fn(), configurable: true });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
    locale, messages: { "calendar.today": today, "calendar.week": week },
  }))));

  const { container } = render(<MessagesProvider><Calendar title="Calendar under test" /></MessagesProvider>);
  expect(container.querySelector(".fc-daygrid-day")).not.toBeNull();
  await screen.findByRole("button", { name: today });
  expect(container.querySelector(".fc-daygrid-day")).not.toBeNull();

  fireEvent.click(screen.getByRole("button", { name: week }));
  expect(container.querySelector(".fc-timegrid-slot")).not.toBeNull();
});
