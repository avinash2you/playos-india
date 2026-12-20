import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../utils/cn";

export const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-border bg-surface-elevated text-foreground",
        available:
          "border-slot-available-border bg-slot-available-bg text-slot-available-fg",
        held: "border-slot-held-border bg-slot-held-bg text-slot-held-fg",
        booked:
          "border-slot-booked-border bg-slot-booked-bg text-slot-booked-fg line-through",
        verified:
          "border-slot-checked-in-border bg-slot-checked-in-bg text-slot-checked-in-fg",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}
