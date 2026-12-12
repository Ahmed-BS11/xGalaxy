/**
 * Icons of the goal panels (side panel, hover card, replay controls), drawn
 * inline like those in icons.tsx: 16-unit strokes in currentColor, no icon
 * font or package, and no text glyphs whose look depends on the system font.
 */
import type { ReactNode } from "react";

function Stroke({ size, children }: { size: number; children: ReactNode }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/** Three linked stars: find the goals nearest to this one. */
export function SimilarIcon({ size = 14 }: { size?: number }) {
  return (
    <Stroke size={size}>
      <path d="M5.4 6.6 10.6 4.4M5.6 9.1l4.8 2.6" />
      <circle cx="4" cy="7.8" r="1.6" />
      <circle cx="12" cy="3.8" r="1.6" />
      <circle cx="12" cy="12.4" r="1.6" />
    </Stroke>
  );
}

/** Leaves the site: opens in a new tab. */
export function ExternalIcon({ size = 12 }: { size?: number }) {
  return (
    <Stroke size={size}>
      <path d="M6.5 3.5H4A1.5 1.5 0 0 0 2.5 5v7A1.5 1.5 0 0 0 4 13.5h7a1.5 1.5 0 0 0 1.5-1.5V9.5M9.5 2.5h4v4M13.5 2.5 7.5 8.5" />
    </Stroke>
  );
}

export function PlayFilledIcon({ size = 12 }: { size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M4.5 2.75v10.5a.6.6 0 0 0 .9.52l8.6-5.25a.6.6 0 0 0 0-1.04L5.4 2.23a.6.6 0 0 0-.9.52z" fill="currentColor" />
    </svg>
  );
}

export function PauseIcon({ size = 12 }: { size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect x="3.5" y="2.5" width="3" height="11" rx="0.8" fill="currentColor" />
      <rect x="9.5" y="2.5" width="3" height="11" rx="0.8" fill="currentColor" />
    </svg>
  );
}
