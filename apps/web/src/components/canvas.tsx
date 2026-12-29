import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The Soft Specimen backdrop: warm ivory paper, soft pastel washes and a faint
 * technical grid that fades toward the bottom. Wrap focal page content in it.
 */
export function PageCanvas({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("relative isolate overflow-hidden bg-cream", className)}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 -right-28 -z-10 size-[30rem] rounded-full bg-butter/70 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/3 -left-40 -z-10 size-[26rem] rounded-full bg-sage/70 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-32 -bottom-32 -z-10 size-[24rem] rounded-full bg-coral/25 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="bg-grid pointer-events-none absolute inset-0 -z-10 [mask-image:linear-gradient(to_bottom,black_0%,rgba(0,0,0,0.55)_62%,transparent_100%)]"
      />
      {children}
    </div>
  );
}
