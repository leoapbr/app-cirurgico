import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * Selo de situação. As variantes seguem o código de cores do app:
 * success = confirmado/ativo, warning = pendente/vencido, destructive = recusado,
 * outline = encerrado/cancelado, secondary = informativo.
 */
const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap before:size-1.5 before:rounded-full before:bg-current before:content-['']",
  {
    variants: {
      variant: {
        default: "bg-success-soft text-primary",
        success: "bg-success-soft text-primary",
        secondary: "bg-secondary text-secondary-foreground before:hidden",
        outline: "border text-muted-foreground",
        warning: "bg-warning text-warning-foreground",
        destructive: "bg-destructive-soft text-destructive",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export function Badge({
  className,
  variant,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
