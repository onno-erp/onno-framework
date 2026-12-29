import { Group, TimeField, DateInput as AriaDateInput, DateSegment } from "react-aria-components";
import { parseTime, type Time } from "@internationalized/date";
import { cn } from "../../lib/utils";
import { dateInputCls, dateSegmentCls, TimeClearButton } from "../ui/date-input";

export interface TimePickerProps {
  /** "HH:mm" or "HH:mm:ss"; "" / undefined when empty. */
  value?: string;
  onChange: (val: string) => void;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  isDisabled?: boolean;
  isReadOnly?: boolean;
  isRequired?: boolean;
  isInvalid?: boolean;
  className?: string;
}

function parseValue(value: string | undefined): Time | null {
  if (!value) return null;
  try {
    // Drop a fractional second ("09:30:15.250"): the field edits minute precision.
    return parseTime(value.split(".")[0]);
  } catch {
    return null;
  }
}

/** A 24-hour time-of-day field for `LocalTime` attributes; emits "HH:mm", or "" when cleared. */
export function TimePicker({ value, onChange, className, ...props }: TimePickerProps) {
  return (
    <Group
      role="presentation"
      isDisabled={props.isDisabled}
      isInvalid={props.isInvalid}
      className={cn(dateInputCls, className)}
    >
      <TimeField
        {...props}
        validationBehavior="aria"
        className="flex min-w-0 flex-1 items-center gap-1"
        value={parseValue(value)}
        onChange={(next) => onChange(next ? next.toString().slice(0, 5) : "")}
        granularity="minute"
        hourCycle={24}
        shouldForceLeadingZeros
      >
        <AriaDateInput className="-ml-px flex min-w-0 flex-1 items-center overflow-hidden px-px py-0.5">
          {(segment) => <DateSegment segment={segment} className={dateSegmentCls} />}
        </AriaDateInput>
        <TimeClearButton />
      </TimeField>
    </Group>
  );
}
