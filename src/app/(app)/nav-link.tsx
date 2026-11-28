"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const pathname = usePathname();
  const active = href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-3 rounded-md px-3 py-2 text-[0.9375rem] font-medium text-rail-foreground/85 transition-colors hover:bg-white/8 hover:text-white",
        "[&_svg]:size-[18px] [&_svg]:shrink-0 [&_svg]:text-rail-muted",
        active && "bg-white/12 text-white [&_svg]:text-white shadow-[inset_3px_0_0_var(--color-rail-muted)]",
      )}
    >
      {children}
    </Link>
  );
}
