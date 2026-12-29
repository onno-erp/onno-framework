import * as React from "react";
import {
  DatePicker as AriaDatePicker,
  DateRangePicker as AriaDateRangePicker,
  DateField as AriaDateField,
  DateInput as AriaDateInput,
  CalendarContext,
  DateFieldStateContext,
  DatePickerStateContext,
  DateRangePickerStateContext,
  TimeFieldStateContext,
  DateSegment,
  Dialog,
  Group,
  Popover,
  TimeField,
  Button as AriaButton,
} from "react-aria-components";
import type {
  DateValue,
  DatePickerProps as AriaDatePickerProps,
  DateRangePickerProps as AriaDateRangePickerProps,
} from "react-aria-components";
import {
  CalendarDate,
  GregorianCalendar,
  Time,
  now,
  parseDate,
  parseTime,
  toCalendar,
  toCalendarDate,
  toCalendarDateTime,
  toTime,
  today,
} from "@internationalized/date";
import { CalendarIcon } from "lucide-react";
import { cn } from "../../lib/utils";
import { displayTimeZone, instantToWall, isInstantString, normalizeInstant } from "../../lib/time-zone";
import { Button } from "./button";
import { Calendar, RangeCalendar, moveOptionFocus } from "./calendar";
import { ClearButton, fieldButtonClass } from "./field-button";
import { fieldFrameWithinClass } from "./field-frame";
import { optionRowClass } from "./option";
import { useMessages } from "../../providers/messages-provider";

/** The bordered field shell, shared with the time-of-day field. The right padding suits a `FieldButton`. */
export const dateInputCls =
  cn(fieldFrameWithinClass, "flex h-9 w-full items-center gap-1 py-1 pl-3 pr-1.5");

/**
 * Segments carry no padding, so a date reads as one word and starts where the text of an input does;
 * the focus tint is drawn with a ring outside the box. Separators keep the font's normal widths, and
 * `whitespace-pre` keeps the space between the date and the time.
 */
export const dateSegmentCls =
  "shrink-0 whitespace-pre rounded-[0.1875rem] tabular-nums caret-transparent outline-none data-[focused=true]:bg-accent data-[focused=true]:text-accent-foreground data-[focused=true]:ring-1 data-[focused=true]:ring-accent data-[type=literal]:normal-nums data-[placeholder=true]:text-muted-foreground";

/** The segments' row. The 1px inset leaves room for the first segment's focus ring inside the clip. */
const segmentsCls = "-ml-px flex min-w-0 items-center overflow-hidden px-px py-0.5";

/** In a line-item grid the buttons rest with the row, like the chevrons of the other cells. */
const restingCls =
  "[@media(hover:hover)]:[.onno-lines_tr:not(:hover):not(:focus-within)_&]:opacity-0";

const popoverCls =
  "z-50 overflow-y-auto rounded-card border bg-popover p-0 text-popover-foreground shadow-raised outline-none data-[entering]:animate-in data-[entering]:fade-in-0 data-[entering]:zoom-in-95 data-[entering]:duration-100 motion-reduce:animate-none";

interface FieldState {
  segments: { type: string; isEditable: boolean; isPlaceholder: boolean }[];
}

const hasEntry = (state: FieldState | null) =>
  !!state?.segments.some((segment) => segment.isEditable && !segment.isPlaceholder);

/**
 * Empties the field, and a half-typed one too, then puts the cursor back on its first segment. On a
 * touch screen that focus would only raise the keyboard, so it is skipped there.
 */
function SegmentClearButton({ onClear }: { onClear: () => void }) {
  return (
    <ClearButton
      className={restingCls}
      // The group around it focuses a segment on press and swallows Enter: this press is the button's own.
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") event.stopPropagation();
      }}
      onClick={(event) => {
        const field = event.currentTarget.closest(".onno-field");
        onClear();
        if (!window.matchMedia?.("(pointer: coarse)").matches) {
          field?.querySelector<HTMLElement>('[role="spinbutton"]')?.focus();
        }
      }}
    />
  );
}

/** The clear button of a `TimeField`. Place it inside one. */
export function TimeClearButton() {
  const state = React.useContext(TimeFieldStateContext);
  if (!state || state.isDisabled || state.isReadOnly || state.isRequired || !hasEntry(state)) return null;
  return <SegmentClearButton onClear={() => state.setValue(null)} />;
}

function CalendarButton() {
  const t = useMessages();
  return (
    <AriaButton className={cn(fieldButtonClass, restingCls)} aria-label={t("calendar.open")}>
      {/* react-aria drops `title` from its button; the glyph carries it, as a FieldButton does. */}
      <span title={t("calendar.open")} className="grid size-full place-items-center">
        <CalendarIcon aria-hidden="true" />
      </span>
    </AriaButton>
  );
}

type SegmentOrder = ("day" | "month" | "year")[];

/**
 * A pasted date as `{ date: "2019-04-23", time?: "14:30" }`, or null. ISO and dotted dates mean one
 * thing everywhere; with slashes or dashes the parts come in the field's own order.
 */
export function parsePastedDate(text: string, order: SegmentOrder): { date: string; time?: string } | null {
  const match = /^(\d{1,4})([./-])(\d{1,2})\2(\d{1,4})(?:(?:,?[ \u00a0\u202f]+|T)(\d{1,2}):(\d{2})(?::[0-5]\d(?:\.\d+)?)?)?$/.exec(text.trim());
  if (!match) return null;
  const [, a, separator, b, c, hour, minute] = match;
  const parts: SegmentOrder = a.length === 4 ? ["year", "month", "day"] : separator === "." ? ["day", "month", "year"] : order;
  const found = Object.fromEntries(parts.map((part, i) => [part, [a, b, c][i]]));
  if (found.year?.length !== 4) return null;
  const date = `${found.year}-${found.month.padStart(2, "0")}-${found.day.padStart(2, "0")}`;
  const time = hour ? `${hour.padStart(2, "0")}:${minute}` : undefined;
  try {
    parseDate(date);
    if (time) parseTime(time);
    return { date, time };
  } catch {
    return null;
  }
}

/** The time a day gets when none was chosen: the placeholder's, else the start of the working day. */
function defaultTime(placeholder: DateValue | null | undefined): Time {
  return placeholder && "hour" in placeholder ? new Time(placeholder.hour, placeholder.minute) : new Time(9, 0);
}

interface FieldPartsProps {
  withCalendar: boolean;
  isRequired?: boolean;
  isDisabled?: boolean;
  isReadOnly?: boolean;
  placeholder?: DateValue | null;
  minValue?: DateValue | null;
  maxValue?: DateValue | null;
  timeZone: string;
  zoneLabel?: string;
  onInstant?: (iso: string) => void;
}

/** What is inside the field shell. It reads the segments' state, which knows half-typed values. */
function FieldParts({ withCalendar, isRequired, isDisabled, isReadOnly, placeholder, minValue, maxValue, timeZone, zoneLabel, onInstant }: FieldPartsProps) {
  const picker = React.useContext(DatePickerStateContext)!;
  const field = React.useContext(DateFieldStateContext)!;
  const locked = !!isDisabled || !!isReadOnly;
  const clearable = !isRequired && !locked;
  const empty = !hasEntry(field);

  // The time in the field, also when only the time has been typed so far.
  const typed = (type: string) => field.segments.find((segment) => segment.type === type && !segment.isPlaceholder)?.value;
  const hour = picker.hasTime ? typed("hour") : undefined;
  const time = hour == null ? null : new Time(hour, typed("minute") ?? 0);

  const [year, month, day] = [typed("year"), typed("month"), typed("day")];
  const typedDay = year == null || month == null || day == null ? null
    : toCalendar(new CalendarDate(field.calendar, year, month, day), new GregorianCalendar());

  // The calendar button is off in a locked field, yet Alt+Down in a segment would still open the popover.
  React.useEffect(() => { if (locked && picker.isOpen) picker.setOpen(false); }, [locked, picker]);

  const commit = (date: DateValue, at: Time | null) => {
    if (locked) return;
    const chosen = toCalendarDate(date);
    const next = picker.hasTime ? toCalendarDateTime(chosen, at ?? defaultTime(placeholder)) : chosen;
    // The same wall time again would resolve a stored moment anew, and could move it by an hour.
    const complete = !field.segments.some((segment) => segment.isEditable && segment.isPlaceholder);
    if (complete && picker.value?.compare(next) === 0) return;
    picker.setValue(next);
  };

  const onPaste = (event: React.ClipboardEvent) => {
    if (locked) return;
    const raw = event.clipboardData.getData("text");
    // Several cells or lines, the last one's own line break aside: a line grid takes those.
    if (/[\t\r\n]/.test(raw.replace(/\r?\n$/, ""))) return;
    let text = raw.trim();
    const instant = onInstant && normalizeInstant(text);
    if (instant) {
      event.preventDefault();
      onInstant(instant);
      return;
    }
    if (picker.hasTime && isInstantString(text)) text = instantToWall(normalizeInstant(text), timeZone);
    const order = field.segments.map((segment) => segment.type).filter((type) => type === "day" || type === "month" || type === "year");
    const pasted = parsePastedDate(text, order as SegmentOrder);
    if (!pasted) return;
    event.preventDefault();
    commit(parseDate(pasted.date), pasted.time ? parseTime(pasted.time) : time);
  };

  return (
    <>
      <div onPaste={onPaste} className={cn("flex min-w-0", !zoneLabel && "flex-1")}>
        <AriaDateInput className={cn(segmentsCls, "flex-1", empty && "text-muted-foreground")}>
          {(segment) => <DateSegment segment={segment} className={dateSegmentCls} />}
        </AriaDateInput>
      </div>
      {zoneLabel ? (
        <span
          title={timeZone}
          data-testid="instant-zone"
          className="min-w-0 flex-1 select-none truncate pl-0.5 text-xs text-muted-foreground"
        >
          {zoneLabel}
        </span>
      ) : null}
      {clearable && !empty ? (
        <SegmentClearButton onClear={() => field.setValue(null)} />
      ) : null}
      {withCalendar ? (
        <>
          <CalendarButton />
          {locked ? null : <Popover className={popoverCls}>
            {/* The popover's own time field must not find the state of this field. */}
            <DateFieldStateContext.Provider value={null}>
              <Dialog className="outline-none">
                <PickerPanel
                  time={time}
                  typedDay={typedDay}
                  clearable={clearable}
                  commit={commit}
                  onInstant={onInstant}
                  timeZone={timeZone}
                  minValue={minValue}
                  maxValue={maxValue}
                />
              </Dialog>
            </DateFieldStateContext.Provider>
          </Popover>}
        </>
      ) : null}
    </>
  );
}

/** The popover: the calendar, the time beside it (below it on a phone), and the shortcuts. */
function PickerPanel({
  time,
  typedDay,
  clearable,
  commit,
  onInstant,
  timeZone,
  minValue,
  maxValue,
}: {
  time: Time | null;
  /** The day in the field, also while it still lacks a time and so is no value yet. */
  typedDay: CalendarDate | null;
  clearable: boolean;
  commit: (date: DateValue, time: Time | null) => void;
  onInstant?: (iso: string) => void;
  timeZone: string;
  minValue?: DateValue | null;
  maxValue?: DateValue | null;
}) {
  const t = useMessages();
  const picker = React.useContext(DatePickerStateContext)!;
  const calendar = React.useContext(CalendarContext);
  const { value, hasTime } = picker;
  const day = typedDay ?? value;
  const current = today(timeZone);
  const currentBlocked = (!!minValue && current.compare(toCalendarDate(minValue)) < 0)
    || (!!maxValue && current.compare(toCalendarDate(maxValue)) > 0);

  const pickTime = (next: Time) => commit(day ?? current, next);

  return (
    <>
      <div className="flex max-sm:mx-auto max-sm:w-[17.25rem] max-sm:flex-col">
        <CalendarContext.Provider
          value={{
            ...calendar,
            value: day,
            // The month it opens on; the placeholder's would win over the value.
            ...(day && { defaultFocusedValue: day }),
            // With a time to choose the popover stays open and the day lands in the field at once.
            onChange: (date: DateValue) => {
              commit(date, time);
              if (!hasTime) picker.close();
            },
          }}
        >
          {/* Six weeks tall where there is room, so paging the months does not move what is below. */}
          <Calendar className="sm:min-h-[18.5rem]" />
        </CalendarContext.Provider>
        {hasTime ? (
          <TimePanel
            time={time}
            onTime={pickTime}
            onSlot={(slot) => {
              pickTime(slot);
              // The day was there already: nothing is left to choose.
              if (day) picker.close();
            }}
            onDone={picker.close}
          />
        ) : null}
      </div>
      {/* Sticky: on a short screen the popover scrolls, and the actions stay in reach. */}
      <div className="sticky bottom-0 z-10 flex items-center justify-between gap-2 border-t bg-popover p-2">
        {clearable && value ? (
          <Button
            variant="ghost" size="toolbar" tooltip={false} className="text-muted-foreground"
            onClick={() => { picker.setValue(null); picker.close(); }}
          >
            {t("list.clear")}
          </Button>
        ) : <span />}
        <Button
          variant="ghost" size="toolbar" tooltip={false} disabled={currentBlocked}
          onClick={() => {
            if (hasTime && onInstant) onInstant(new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString());
            else commit(current, hasTime ? toTime(now(timeZone)).set({ second: 0, millisecond: 0 }) : null);
            picker.close();
          }}
        >
          {hasTime ? t("calendar.now") : t("calendar.today")}
        </Button>
      </div>
    </>
  );
}

const SLOTS = Array.from({ length: 48 }, (_, i) => new Time(Math.floor(i / 2), (i % 2) * 30));
const minutesOf = (time: Time) => time.hour * 60 + time.minute;

/** Typed hours and minutes over a list of half hours. */
function TimePanel({
  time,
  onTime,
  onSlot,
  onDone,
}: {
  time: Time | null;
  onTime: (time: Time) => void;
  onSlot: (time: Time) => void;
  onDone: () => void;
}) {
  const t = useMessages();
  const listRef = React.useRef<HTMLDivElement>(null);
  const minutes = time ? minutesOf(time) : null;
  // The nearest half hour is where the list opens and where Tab enters it.
  const nearest = Math.min(SLOTS.length - 1, Math.floor((minutes ?? 9 * 60) / 30));

  React.useLayoutEffect(() => {
    const list = listRef.current;
    const slot = list?.children[nearest] as HTMLElement | undefined;
    if (!list || !slot) return;
    // Only the list may scroll: scrollIntoView would move the page behind the popover as well.
    list.scrollTop = slot.offsetTop - (list.clientHeight - slot.offsetHeight) / 2;
    list.scrollLeft = slot.offsetLeft - (list.clientWidth - slot.offsetWidth) / 2;
  }, [nearest]);

  return (
    <div className="relative border-t sm:w-24 sm:border-l sm:border-t-0">
      {/* Out of the flow beside the calendar, whose height the list then takes. */}
      <div className="flex gap-2 p-2 sm:absolute sm:inset-0 sm:flex-col">
        <TimeField
          aria-label={t("calendar.time")}
          value={time}
          onChange={(next) => { if (next) onTime(new Time(next.hour, next.minute)); }}
          granularity="minute"
          hourCycle={24}
          shouldForceLeadingZeros
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); onDone(); } }}
          className="shrink-0"
        >
          <AriaDateInput className={cn(dateInputCls, "h-8 justify-center gap-0 px-3 max-sm:h-11")}>
            {(segment) => <DateSegment segment={segment} className={dateSegmentCls} />}
          </AriaDateInput>
        </TimeField>
        <div
          ref={listRef}
          role="listbox"
          aria-label={t("calendar.time")}
          onKeyDown={moveOptionFocus}
          className="relative flex min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain max-sm:[scrollbar-width:none] sm:flex-col"
        >
          {SLOTS.map((slot, i) => {
            const on = minutes === minutesOf(slot);
            return (
              <button
                key={i}
                type="button"
                role="option"
                aria-selected={on}
                tabIndex={i === nearest ? 0 : -1}
                onClick={() => onSlot(slot)}
                className={cn(
                  optionRowClass,
                  "shrink-0 justify-center tabular-nums max-sm:w-auto",
                  on && "bg-primary text-primary-foreground hover:bg-primary focus-visible:bg-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-foreground"
                )}
              >
                {slot.toString().slice(0, 5)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface DateInputProps<T extends DateValue>
  extends Omit<AriaDatePickerProps<T>, "children"> {
  className?: string;
  withCalendar?: boolean;
  /** The zone whose clock "Today" and "Now" follow; defaults to the display zone. */
  timeZone?: string;
  /** A short zone name shown quietly after the time, for values that are absolute moments. */
  zoneLabel?: string;
  /** Takes a known absolute moment, pasted or "Now", as it is; as wall time a repeated hour would be ambiguous. */
  onInstant?: (iso: string) => void;
}

export function DateInput<T extends DateValue>({
  className,
  withCalendar = true,
  timeZone = displayTimeZone(),
  zoneLabel,
  onInstant,
  ...props
}: DateInputProps<T>) {
  return (
    // "aria": a required date is reported by the form, not by the browser's own bubble.
    <AriaDatePicker validationBehavior="aria" {...props} className={cn("w-full", className)}>
      <Group className={dateInputCls}>
        <AriaDateField className="contents">
          <FieldParts
            withCalendar={withCalendar}
            isRequired={props.isRequired}
            isDisabled={props.isDisabled}
            isReadOnly={props.isReadOnly}
            placeholder={props.placeholderValue}
            minValue={props.minValue}
            maxValue={props.maxValue}
            timeZone={timeZone}
            zoneLabel={zoneLabel}
            onInstant={onInstant}
          />
        </AriaDateField>
      </Group>
    </AriaDatePicker>
  );
}

interface DateRangeInputProps<T extends DateValue>
  extends Omit<AriaDateRangePickerProps<T>, "children"> {
  className?: string;
  numberOfMonths?: 1 | 2;
}

function RangeClearButton({ locked }: { locked: boolean }) {
  const state = React.useContext(DateRangePickerStateContext);
  if (locked || !state?.value.start || !state.value.end) return null;
  return <SegmentClearButton onClear={() => state.setValue(null)} />;
}

export function DateRangeInput<T extends DateValue>({
  className,
  numberOfMonths = 2,
  ...props
}: DateRangeInputProps<T>) {
  return (
    <AriaDateRangePicker validationBehavior="aria" {...props} className={cn("w-full", className)}>
      <Group className={dateInputCls}>
        <AriaDateInput slot="start" className={segmentsCls}>
          {(segment) => <DateSegment segment={segment} className={dateSegmentCls} />}
        </AriaDateInput>
        <span aria-hidden="true" className="text-muted-foreground">
          –
        </span>
        <AriaDateInput slot="end" className={cn(segmentsCls, "flex-1")}>
          {(segment) => <DateSegment segment={segment} className={dateSegmentCls} />}
        </AriaDateInput>
        <RangeClearButton locked={!!props.isDisabled || !!props.isReadOnly || !!props.isRequired} />
        <CalendarButton />
      </Group>
      <Popover className={popoverCls}>
        <Dialog className="outline-none">
          <RangeCalendar numberOfMonths={numberOfMonths} />
        </Dialog>
      </Popover>
    </AriaDateRangePicker>
  );
}
