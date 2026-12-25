import * as React from "react";
import { cn } from "@/lib/utils";

interface ProgressProps extends React.ComponentProps<"div"> {
  /** 0–100 for determinate progress, or `null` for an indeterminate bar. */
  value?: number | null;
  label?: string;
}

function Progress({ value = null, label, className, ...props }: ProgressProps) {
  const clamped = value === null ? null : Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clamped ?? undefined}
      aria-valuetext={clamped === null ? "In progress" : undefined}
      data-slot="progress"
      className={cn(
        "relative h-3.5 w-full overflow-hidden rounded-full border-2 border-ink bg-paper",
        className,
      )}
      {...props}
    >
      {clamped === null ? (
        <div className="absolute inset-y-0 left-0 w-[30%] animate-slide rounded-full bg-lime" />
      ) : (
        <div
          className="h-full rounded-full bg-lime transition-[width] duration-500 ease-out"
          style={{ width: `${clamped}%` }}
        />
      )}
    </div>
  );
}

export { Progress };
