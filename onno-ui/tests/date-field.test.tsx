import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "react-aria-components";
import { getLocalTimeZone, today } from "@internationalized/date";
import { DatePicker, type DatePickerProps } from "@/components/fields/date-picker";
import { DateTimePicker } from "@/components/fields/date-time-picker";
import { InstantPicker } from "@/components/fields/instant-picker";
import { TimePicker } from "@/components/fields/time-picker";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { parsePastedDate } from "@/components/ui/date-input";

afterEach(cleanup);

/** A controlled field, as a form holds it. */
function field(Picker: React.ComponentType<DatePickerProps>, initial: string, props: Partial<DatePickerProps> = {}) {
  const onChange = vi.fn();
  function Host() {
    const [value, setValue] = useState(initial);
    return (
      <I18nProvider locale="ru-RU">
        <Picker aria-label="When" {...props} value={value} onChange={(next) => { onChange(next); setValue(next); }} />
      </I18nProvider>
    );
  }
  const view = render(<Host />);
  return { ...view, onChange, segment: (type: string) => view.container.querySelector<HTMLElement>(`[data-type="${type}"]`)! };
}
const clear = () => screen.queryByRole("button", { name: "Clear value" });
const open = async () => {
  fireEvent.click(screen.getByRole("button", { name: /open calendar/i }));
  return screen.findByRole("dialog");
};
const day = (iso: string) => {
  const [, , d] = iso.split("-");
  return [...document.querySelectorAll<HTMLElement>('[role="gridcell"] [role="button"]')]
    .find((cell) => cell.textContent === String(Number(d)) && !cell.hasAttribute("data-outside-month"))!;
};
const paste = (target: HTMLElement, text: string) => fireEvent.paste(target, { clipboardData: { getData: () => text } });

describe("clearing a date field", () => {
  it("empties the value and leaves the cursor on the first segment", () => {
    const { onChange, segment } = field(DatePicker, "2019-04-23");
    fireEvent.click(clear()!);
    expect(onChange).toHaveBeenLastCalledWith("");
    expect(segment("day")).toHaveAttribute("data-placeholder", "true");
    expect(segment("day")).toHaveFocus();
    expect(clear()).toBeNull();
  });

  it("empties a half-typed date, which has no value yet", () => {
    const { segment } = field(DatePicker, "");
    expect(clear()).toBeNull();
    act(() => segment("day").focus());
    fireEvent.keyDown(segment("day"), { key: "ArrowUp" });
    expect(segment("day")).not.toHaveAttribute("data-placeholder");
    fireEvent.click(clear()!);
    expect(segment("day")).toHaveAttribute("data-placeholder", "true");
  });

  it.each([{ isRequired: true }, { isDisabled: true }, { isReadOnly: true }])("offers nothing to clear with %j", (props) => {
    field(DatePicker, "2019-04-23", props);
    expect(clear()).toBeNull();
  });

  it("clears an instant and a time of day", () => {
    const instant = field(InstantPicker, "2026-01-16T01:00:00Z");
    fireEvent.click(clear()!);
    expect(instant.onChange).toHaveBeenLastCalledWith("");
    cleanup();
    const time = field(TimePicker, "09:30");
    fireEvent.click(clear()!);
    expect(time.onChange).toHaveBeenLastCalledWith("");
  });
});

describe("the date popover", () => {
  it.each([{ isReadOnly: true }, { isDisabled: true }])("opens nothing from the keyboard with %j", (props) => {
    const { onChange, segment } = field(DateTimePicker, "2026-09-09T14:37", props);
    fireEvent.keyDown(segment("day"), { key: "ArrowDown", altKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("closes once a day is picked in a date field", async () => {
    const { onChange } = field(DatePicker, "2019-04-23");
    await open();
    fireEvent.click(day("2019-04-10"));
    expect(onChange).toHaveBeenLastCalledWith("2019-04-10");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("stays open for the time, which it keeps when the day changes", async () => {
    const { onChange } = field(DateTimePicker, "2026-09-09T14:37");
    await open();
    fireEvent.click(day("2026-09-10"));
    expect(onChange).toHaveBeenLastCalledWith("2026-09-10T14:37");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "16:30" }));
    expect(onChange).toHaveBeenLastCalledWith("2026-09-10T16:30");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("gives a day without a time the start of the working day", async () => {
    const { onChange } = field(DateTimePicker, "");
    await open();
    const now = today(getLocalTimeZone()).toString();
    fireEvent.click(day(now));
    expect(onChange).toHaveBeenLastCalledWith(`${now}T09:00`);
  });

  it.each(["slot", "typed"])("keeps a typed date without a time when the time is chosen in the popover: %s", async (how) => {
    const { onChange, segment } = field(DateTimePicker, "");
    for (const [type, digits] of [["day", "23"], ["month", "04"], ["year", "2019"]]) {
      act(() => segment(type).focus());
      for (const data of digits) {
        const input = new InputEvent("beforeinput", { data, inputType: "insertText", bubbles: true, cancelable: true });
        await act(async () => { segment(type).dispatchEvent(input); });
      }
    }
    expect(onChange).not.toHaveBeenCalled();
    const dialog = await open();
    expect(day("2019-04-23").closest('[role="gridcell"]')).toHaveAttribute("aria-selected", "true");
    if (how === "slot") {
      fireEvent.click(screen.getByRole("option", { name: "14:30" }));
      expect(onChange).toHaveBeenLastCalledWith("2019-04-23T14:30");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    } else {
      for (const type of ["hour", "minute"]) {
        const part = dialog.querySelector<HTMLElement>(`[data-type="${type}"]`)!;
        act(() => part.focus());
        fireEvent.keyDown(part, { key: "ArrowUp" });
      }
      expect(onChange.mock.lastCall![0]).toMatch(/^2019-04-23T\d\d:\d\d$/);
    }
  });

  it("keeps the stored moment when the time or day it has is chosen again", async () => {
    const { onChange } = field((props) => <InstantPicker {...props} timeZone="America/New_York" />, "2026-11-01T06:30:00Z");
    await open();
    fireEvent.click(day("2026-11-01"));
    fireEvent.click(screen.getByRole("option", { name: "01:30" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onChange).not.toHaveBeenCalled();
  });

  it("takes Now as the moment it is in the hour a clock change repeats", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-01T06:30:42Z") });
    try {
      const { onChange } = field((props) => <InstantPicker {...props} timeZone="America/New_York" />, "");
      await open();
      fireEvent.click(screen.getByRole("button", { name: "Now" }));
      expect(onChange).toHaveBeenLastCalledWith("2026-11-01T06:30:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes a pasted moment with any offset, and none on a day that does not exist", () => {
    const { onChange, segment } = field((props) => <InstantPicker {...props} timeZone="UTC" />, "2026-01-16T01:00:00Z");
    paste(segment("day"), "2026-02-00T10:00:00Z");
    expect(onChange).not.toHaveBeenCalled();
    paste(segment("day"), "2026-03-01T10:00:00-03:30");
    expect(onChange).toHaveBeenLastCalledWith("2026-03-01T13:30:00.000Z");
  });

  it("has Now and Clear, and no Clear for a required field", async () => {
    const { onChange } = field(DateTimePicker, "2026-09-09T14:37");
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Now" }));
    expect(onChange.mock.lastCall![0]).toMatch(new RegExp(`^${today(getLocalTimeZone())}T\\d\\d:\\d\\d$`));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onChange).toHaveBeenLastCalledWith("");
    cleanup();
    field(DatePicker, "2026-09-09", { isRequired: true });
    await open();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(screen.getByRole("button", { name: "Today" })).toBeInTheDocument();
  });
});

it("does not close a popover it is used in", async () => {
  render(
    <Popover defaultOpen>
      <PopoverTrigger>Schedule</PopoverTrigger>
      <PopoverContent aria-label="Schedule a call">
        <DateTimePicker aria-label="When" value="2026-09-09T14:30" onChange={() => {}} />
      </PopoverContent>
    </Popover>
  );
  fireEvent.click(screen.getByRole("button", { name: /open calendar/i }));
  const slot = await screen.findByRole("option", { name: "16:30" });
  await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
  fireEvent.pointerDown(slot);
  act(() => slot.focus());
  fireEvent.click(slot);
  await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
  expect(screen.getByRole("dialog", { name: "Schedule a call" })).toBeInTheDocument();
});

describe("pasting a date", () => {
  it("reads ISO and dotted dates everywhere, and the rest in the field's order", () => {
    const us = ["month", "day", "year"] as const;
    expect(parsePastedDate("2019-04-23", [...us])).toEqual({ date: "2019-04-23" });
    expect(parsePastedDate(" 23.4.2019 ", [...us])).toEqual({ date: "2019-04-23" });
    expect(parsePastedDate("04/23/2019", [...us])).toEqual({ date: "2019-04-23" });
    expect(parsePastedDate("23/04/2019 9:05", ["day", "month", "year"])).toEqual({ date: "2019-04-23", time: "09:05" });
    expect(parsePastedDate("2019-04-23T14:30:00", [...us])).toEqual({ date: "2019-04-23", time: "14:30" });
    for (const bad of ["31.02.2019", "23.04.19", "23.04.2019 25:00", "2026-09-10T14:30:99", "hello", ""]) expect(parsePastedDate(bad, [...us])).toBeNull();
  });

  it("fills the field, keeping the time a pasted day does not have", () => {
    const { onChange, segment } = field(DateTimePicker, "2026-09-09T14:37");
    paste(segment("day"), "23.04.2019");
    expect(onChange).toHaveBeenLastCalledWith("2019-04-23T14:37");
    paste(segment("day"), "2020-01-02 08:15");
    expect(onChange).toHaveBeenLastCalledWith("2020-01-02T08:15");
  });

  it("converts a pasted absolute moment to the zone of an instant field", () => {
    const { onChange, segment } = field(
      (props) => <InstantPicker {...props} timeZone="Asia/Tokyo" />, "2026-01-16T01:00:00Z");
    paste(segment("day"), "2026-03-01T00:00:00Z");
    expect(onChange).toHaveBeenLastCalledWith("2026-03-01T00:00:00.000Z");
  });

  it("keeps a pasted moment in the hour a clock change repeats", () => {
    const { onChange, segment } = field(
      (props) => <InstantPicker {...props} timeZone="America/New_York" />, "2026-01-16T01:00:00Z");
    paste(segment("day"), "2026-11-01T06:30:00Z");
    expect(onChange).toHaveBeenLastCalledWith("2026-11-01T06:30:00.000Z");
    paste(segment("day"), "2026-11-01T01:30:00-0400");
    expect(onChange).toHaveBeenLastCalledWith("2026-11-01T05:30:00.000Z");
  });

  it("leaves several cells or lines to the grid around it", () => {
    const { onChange, segment } = field(DateTimePicker, "2026-09-09T14:37");
    // fireEvent returns true when nothing took the event.
    for (const cells of ["23.04.2019\t14:30", "23.04.2019\n14:30", "23.04.2019\t"]) expect(paste(segment("day"), cells)).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    expect(paste(segment("day"), "23.04.2019\u00a014:30\r\n")).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith("2019-04-23T14:30");
  });
});
