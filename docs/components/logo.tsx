import type { SVGProps } from "react";

/** The Flowblade mark: a blade whose edge is a flowing line. */
export function LogoMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" {...props}>
      <path d="M5 27 L21 3 H28 L12 27 Z" fill="currentColor" />
      <path
        d="M3 20 C 9 20, 11 14, 17 14 S 24 20, 29 20"
        stroke="var(--color-fd-background)"
        strokeWidth="2.2"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className ?? ""}`}>
      <LogoMark className="size-5 text-fd-primary" />
      <span className="font-semibold tracking-tight">flowblade</span>
    </span>
  );
}
