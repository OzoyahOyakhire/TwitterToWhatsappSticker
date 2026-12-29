import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit items-center gap-1.5 rounded-full border-[1.5px] border-ink px-2.5 py-1 font-mono text-[10.5px] leading-none font-bold tracking-[0.08em] whitespace-nowrap uppercase [&_svg]:size-3 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        paper: "bg-paper text-ink",
        ink: "bg-ink text-paper",
        orange: "bg-orange text-ink",
        butter: "bg-butter text-ink",
        sage: "bg-sage text-ink",
        peach: "bg-peach text-ink",
      },
    },
    defaultVariants: { variant: "paper" },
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
