import * as React from "react";
import { Search } from "lucide-react";
import { cn } from "../../lib/utils";
import { useMessages } from "../../providers/messages-provider";
import { ClearButton } from "./field-button";
import { fieldFrameWithinClass } from "./field-frame";

type SearchInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (value: string) => void;
  /** `field` stands on its own; `menu` is the borderless first row of a popover, ruled off below. */
  variant?: "field" | "menu";
};

/** The one search box: a magnifier, the text, and a clear button once there is some. */
const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(
  ({ value, onValueChange, variant = "field", className, placeholder, ...props }, ref) => {
    const t = useMessages();
    const input = React.useRef<HTMLInputElement | null>(null);
    React.useImperativeHandle(ref, () => input.current!, []);
    const hint = placeholder ?? t("list.search");
    return (
      <div
        data-disabled={props.disabled || undefined}
        className={cn(
          "flex items-center gap-2 px-3 text-sm",
          variant === "field"
            ? cn(fieldFrameWithinClass, "h-9")
            : "h-10 shrink-0 border-b border-border",
          className,
        )}
      >
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          aria-label={hint}
          autoComplete="off"
          spellCheck={false}
          {...props}
          ref={input}
          type="text"
          value={value}
          placeholder={hint}
          onChange={(event) => onValueChange(event.target.value)}
          className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
        />
        {value && !props.disabled && !props.readOnly ? (
          <ClearButton
            label={t("list.clear")}
            className="-mr-1"
            onClick={() => {
              onValueChange("");
              input.current?.focus();
            }}
          />
        ) : null}
      </div>
    );
  },
);
SearchInput.displayName = "SearchInput";

export { SearchInput };
export type { SearchInputProps };
