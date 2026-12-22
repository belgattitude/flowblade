import { useId } from "react";
import type { SVGProps } from "react";

/**
 * The Flowblade mark: several sources flowing into one, cut out of a disc.
 * Keep the drawing in sync with the favicon (`app/icon.svg`).
 */
export function LogoMark(props: SVGProps<SVGSVGElement>) {
  // the mark is rendered several times per page, each one needs its own mask
  const maskId = useId();
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" {...props}>
      <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">
        <rect width="32" height="32" fill="#fff" />
        <path
          d="M9.2 8.5C16 8.5 14.5 16 22.5 16M6.6 16H22.5M9.2 23.5C16 23.5 14.5 16 22.5 16"
          stroke="#000"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <g fill="#000">
          <circle cx="9.2" cy="8.5" r="1.9" />
          <circle cx="6.6" cy="16" r="1.9" />
          <circle cx="9.2" cy="23.5" r="1.9" />
          <circle cx="22.5" cy="16" r="3.8" />
        </g>
      </mask>
      <circle cx="16" cy="16" r="15.5" fill="currentColor" mask={`url(#${maskId})`} />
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
