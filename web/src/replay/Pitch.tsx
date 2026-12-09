/**
 * StatsBomb pitch markings in pitch units (120 x 80, attacking toward x = 120).
 *
 * Drawn once as static SVG so the replay can share its coordinate system.
 */
export function PitchMarkings() {
  return (
    <g className="pitch-lines" fill="none">
      <rect x={0} y={0} width={120} height={80} />
      <line x1={60} y1={0} x2={60} y2={80} />
      <circle cx={60} cy={40} r={10} />
      <circle cx={60} cy={40} r={0.4} className="pitch-spot" />
      {/* Penalty areas, six-yard boxes, spots and arcs at both ends. */}
      <rect x={0} y={18} width={18} height={44} />
      <rect x={102} y={18} width={18} height={44} />
      <rect x={0} y={30} width={6} height={20} />
      <rect x={114} y={30} width={6} height={20} />
      <circle cx={12} cy={40} r={0.4} className="pitch-spot" />
      <circle cx={108} cy={40} r={0.4} className="pitch-spot" />
      <path d="M 18 32.0 A 10 10 0 0 1 18 48.0" />
      <path d="M 102 32.0 A 10 10 0 0 0 102 48.0" />
      <rect x={-2} y={36} width={2} height={8} className="pitch-goal" />
      <rect x={120} y={36} width={2} height={8} className="pitch-goal pitch-goal-target" />
    </g>
  );
}
