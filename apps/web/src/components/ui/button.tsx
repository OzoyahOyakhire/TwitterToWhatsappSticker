import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex min-w-0 cursor-pointer items-center justify-center gap-2 rounded-full border-[1.5px] border-transparent text-[15px] font-bold whitespace-nowrap transition-[transform,box-shadow,background-color,color,border-color] duration-150 select-none [--chip-h:2rem] [--chip-w:2.25rem] [&:has([data-slot=action-chip])]:pr-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-cream active:translate-y-0 disabled:pointer-events-none disabled:opacity-55 [&>svg]:size-4 [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "border-ink bg-ink text-paper shadow-[0_10px_22px_-12px_rgba(22,23,19,0.75)] hover:-translate-y-0.5 hover:bg-[#25261f] active:shadow-none",
        secondary:
          "border-ink bg-paper text-ink shadow-[0_4px_10px_-6px_rgba(60,48,28,0.38)] hover:-translate-y-0.5 hover:bg-white hover:shadow-[0_7px_14px_-7px_rgba(60,48,28,0.45)] active:shadow-none",
        ghost: "border-transparent text-ink hover:bg-ink/5",
        danger:
          "border-ink bg-orange text-ink shadow-[0_4px_10px_-6px_rgba(255,75,0,0.55)] hover:-translate-y-0.5 hover:bg-orange-dark active:shadow-none",
      },
      size: {
        default: "h-12 px-5 [--chip-h:2rem] [--chip-w:2.25rem]",
        sm: "h-11 px-4 text-sm [--chip-h:1.75rem] [--chip-w:2rem]",
        lg: "h-14 px-6 text-base [--chip-h:2.5rem] [--chip-w:2.75rem]",
        icon: "size-11 p-0 [--chip-h:1.75rem] [--chip-w:2rem]",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : "button";
  return <Comp data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}

export { Button, buttonVariants };
