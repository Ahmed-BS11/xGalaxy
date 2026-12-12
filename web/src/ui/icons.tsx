/**
 * The few interface icons, drawn inline as 16-unit SVG strokes.
 *
 * Inline paths cost a few hundred bytes in total and need no icon font or
 * package; they inherit the text colour through currentColor.
 */
import type { ReactNode } from "react";

function Icon({ size = 16, children }: { size?: number; children: ReactNode }) {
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

export function SearchIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.2 10.2 13.5 13.5" />
    </Icon>
  );
}

export function CloseIcon({ size = 14 }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </Icon>
  );
}

export function FilterIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M2.5 4h11M4.75 8h6.5M7 12h2" />
    </Icon>
  );
}

export function ChevronIcon({ size = 14 }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M4.5 6.25 8 9.75l3.5-3.5" />
    </Icon>
  );
}

/** A small filled play mark: the goal has a video clip. */
export function PlayIcon({ size = 10 }: { size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 10 10" aria-hidden="true" focusable="false">
      <path d="M2.5 1.5v7l6-3.5z" fill="currentColor" />
    </svg>
  );
}

export function ReturnIcon({ size = 12 }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M12.5 3.5v4.25a1.5 1.5 0 0 1-1.5 1.5H4M6.5 6.5 3.75 9.25 6.5 12" />
    </Icon>
  );
}
