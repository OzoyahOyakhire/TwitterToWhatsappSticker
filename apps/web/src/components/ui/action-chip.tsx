import type { ComponentProps } from "react";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The safety-orange tag that sits at the end of pill buttons. Each Button size
 * sets `--chip-h` / `--chip-w`, so the chip scales with the button it lives in.
 * Pass an icon as children to swap the default arrow.
 */
export function ActionChip({ className, children, ...props }: Omit<ComponentProps<"span">, "children"> & { children?: React.ReactNode }) {
  return (
    <span
      aria-hidden="true"
      data-slot="action-chip"
      className={cn(
        "grid h-[var(--chip-h,2rem)] w-[var(--chip-w,2.25rem)] shrink-0 place-items-center rounded-[0.55rem] bg-orange text-ink [&_svg]:size-4 [&_svg]:shrink-0",
        className,
      )}
      {...props}
    >
      {children ?? <ArrowRight strokeWidth={2.4} />}
    </span>
  );
}
