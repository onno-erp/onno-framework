import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn, enumPillStyle } from "../../lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-control border px-2 py-0.5 text-[11px] font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-border bg-secondary text-muted-foreground",
        destructive: "border-transparent bg-destructive text-destructive-foreground",
        outline: "text-muted-foreground",
        success: "border-transparent bg-[hsl(var(--success))] text-[hsl(var(--success-foreground))]",
        warning: "border-transparent bg-[hsl(var(--warning))] text-[hsl(var(--warning-foreground))]",
      },
    },
    defaultVariants: { variant: "default" },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {
  /** What a status means, as a soft tint the theme colours; the default choice for a status chip. */
  tone?: "neutral" | "info" | "success" | "warning" | "danger";
  /** Configured status/tag color; uses the same contrast rules as entity-list status pills. */
  color?: string;
}

const toneClass: Record<NonNullable<BadgeProps["tone"]>, string> = {
  neutral: "border-transparent bg-muted text-muted-foreground",
  info: "border-transparent bg-[hsl(var(--info-text)/0.1)] text-info-text",
  success: "border-transparent bg-success/10 text-success-text",
  warning: "border-transparent bg-warning/15 text-warning-text",
  danger: "border-transparent bg-destructive/10 text-destructive-text",
};

function Badge({ className, variant, tone, color, style, ...props }: BadgeProps) {
  const fill = enumPillStyle(color);
  return <div className={cn(badgeVariants({ variant }), tone && `whitespace-nowrap ${toneClass[tone]}`, fill && "border-transparent", className)} style={{...fill, ...style}} {...props} />;
}

export { Badge, badgeVariants };
