import * as React from "react";
import { cn } from "../../lib/utils";
import { fieldFrameClass } from "./field-frame";

const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        className={cn(
          fieldFrameClass, "flex min-h-[4.5rem] w-full px-3 py-2",
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Textarea.displayName = "Textarea";

export { Textarea };
