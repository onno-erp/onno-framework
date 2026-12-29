import type { ReactNode } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { useMessages } from "../../providers/messages-provider";
import { cn } from "../../lib/utils";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  /** Status colour dot (an enum's hex). */
  color?: string;
  disabled?: boolean;
}

export interface SelectFieldProps<T extends string = string> {
  /** The chosen option's value; "" for none. */
  value: T | "";
  onChange: (value: T | "") => void;
  options: readonly SelectOption<T>[];
  placeholder?: string;
  /** Adds a first choice that clears the value, e.g. "Any airport". */
  clearLabel?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

/** A choice's text with its status colour as a dot, the same in the list and in the closed field. */
export function OptionLabel({ color, children }: { color?: string; children: ReactNode }) {
  if (!color) return <>{children}</>;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span aria-hidden="true" data-status-dot="" className="size-2 shrink-0 rounded-pill ring-1 ring-inset ring-foreground/20" style={{ backgroundColor: color }} />
      <span className="truncate">{children}</span>
    </span>
  );
}

// Radix reserves the empty string for "no value", so the clear choice needs a value of its own.
const CLEAR = "__onno_clear__";

/**
 * A dropdown over a short list of options, in one element: the shared `Select` with its phone
 * sheet and keyboard behaviour. A choice of records is `RefSelect`; two to four options that fit
 * side by side are `Segmented`.
 */
export function SelectField<T extends string = string>({
  value, onChange, options, placeholder, clearLabel, disabled, className, ...rest
}: SelectFieldProps<T>) {
  const t = useMessages();
  const selected = options.find((option) => option.value === value);
  return (
    <Select value={value === "" ? "" : value} disabled={disabled} onValueChange={(next) => onChange(next === CLEAR ? "" : (next as T))}>
      <SelectTrigger {...rest} className={cn("min-w-0", value === "" && "text-muted-foreground", className)}>
        {/* The label is given, not read from the option: on a phone the options mount only once opened. */}
        <SelectValue placeholder={placeholder ?? clearLabel ?? t("select.option")}>
          {selected ? <OptionLabel color={selected.color}>{selected.label}</OptionLabel> : undefined}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {clearLabel ? <SelectItem value={CLEAR}>{clearLabel}</SelectItem> : null}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
            <OptionLabel color={option.color}>{option.label}</OptionLabel>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
