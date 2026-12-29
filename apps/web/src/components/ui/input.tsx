import * as React from "react";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-12 w-full min-w-0 rounded-xl border-[1.5px] border-ink bg-paper px-4 text-base text-ink shadow-[inset_0_2px_0_rgba(22,23,19,0.04)] transition-shadow placeholder:text-ink-mute focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-55 aria-invalid:border-orange",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
