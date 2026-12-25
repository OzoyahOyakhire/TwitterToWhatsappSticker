import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-full border-2 border-ink px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.08em]",
  {
    variants: {
      variant: {
        lime: "bg-lime text-ink",
        paper: "bg-paper text-ink",
        ink: "bg-ink text-cream",
        coral: "bg-coral text-ink",
        sun: "bg-sun text-ink",
        sky: "bg-sky text-ink",
      },
    },
    defaultVariants: { variant: "lime" },
  },
);

function Badge({
  className,
  variant,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
