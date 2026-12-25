import * as React from "react";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-12 w-full min-w-0 rounded-2xl border-2 border-ink bg-paper px-4 text-base text-ink shadow-pop-sm transition-shadow placeholder:text-ink/45 focus-visible:shadow-pop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-55 aria-invalid:border-coral",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
