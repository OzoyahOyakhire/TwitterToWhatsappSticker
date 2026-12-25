import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-full border-2 border-ink text-sm font-bold transition-[transform,box-shadow,background-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-cream disabled:pointer-events-none disabled:opacity-55 active:translate-x-[1px] active:translate-y-[1px] [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "bg-lime text-ink shadow-pop hover:-translate-y-0.5 hover:bg-lime-bright hover:shadow-pop-lg active:shadow-pop-sm",
        secondary:
          "bg-paper text-ink shadow-pop hover:-translate-y-0.5 hover:bg-white active:shadow-pop-sm",
        ink: "bg-ink text-cream shadow-pop hover:-translate-y-0.5 hover:bg-ink-soft active:shadow-pop-sm",
        ghost: "border-transparent text-ink hover:bg-ink/5",
        danger:
          "bg-coral text-ink shadow-pop hover:-translate-y-0.5 hover:bg-[#ff7f63] active:shadow-pop-sm",
      },
      size: {
        default: "h-12 px-6 text-base",
        sm: "h-9 px-4 text-sm",
        lg: "h-14 px-8 text-lg",
        icon: "size-11",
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
