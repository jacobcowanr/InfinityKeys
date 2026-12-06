import type { ReactNode } from "react";

// Isometric drawing kit for the /features diagrams. World units are pixels: x runs down-right on
// screen, y runs down-left, z runs straight up. Everything is plain SVG, so text stays sharp.

const C = 0.8660254;

export type Pt = [number, number, number?];
export type Tone =
  | "indigo"
  | "violet"
  | "teal"
  | "amber"
  | "orange"
  | "rose"
  | "green"
  | "slate"
  | "white"
  | "plinth";

export function p(x: number, y: number, z = 0): [number, number] {
  return [(x - y) * C, (x + y) * 0.5 - z];
}

const pts = (list: [number, number][]) =>
  list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");

/** Shared gradients, filters and arrowheads. Rendered once per page; the diagrams reference it. */
export function IsoDefs() {
  const tones: Tone[] = ["indigo", "violet", "teal", "amber", "orange", "rose", "green", "slate"];
  return (
    <svg className="iso-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="iso-sheen" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".7" />
          <stop offset=".55" stopColor="#fff" stopOpacity=".12" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <filter id="iso-soft" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
        <pattern id="iso-grid" width="34.64" height="20" patternUnits="userSpaceOnUse">
          <circle cx="0" cy="0" r="1.3" />
          <circle cx="17.32" cy="10" r="1.3" />
          <circle cx="34.64" cy="0" r="1.3" />
          <circle cx="0" cy="20" r="1.3" />
          <circle cx="34.64" cy="20" r="1.3" />
        </pattern>
        {tones.map((t) => (
          <marker
            key={t}
            id={`iso-arrow-${t}`}
            className={`iso-arrow t-${t}`}
            viewBox="0 0 10 10"
            refX="7"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0 0L10 5L0 10Z" />
          </marker>
        ))}
      </defs>
    </svg>
  );
}

type BoxProps = {
  x: number;
  y: number;
  z?: number;
  w: number;
  d: number;
  h: number;
  tone: Tone;
  top?: ReactNode;
  topSize?: number;
  shadow?: boolean;
  ghost?: boolean;
  className?: string;
};

/** A solid block: top, front-left (+y) and front-right (+x) faces. */
export function Box({ x, y, z = 0, w, d, h, tone, top, topSize = 17, shadow = true, ghost, className }: BoxProps) {
  const T = [p(x, y, z + h), p(x + w, y, z + h), p(x + w, y + d, z + h), p(x, y + d, z + h)];
  const L = [p(x, y + d, z), p(x + w, y + d, z), p(x + w, y + d, z + h), p(x, y + d, z + h)];
  const R = [p(x + w, y, z), p(x + w, y + d, z), p(x + w, y + d, z + h), p(x + w, y, z + h)];
  const S = [p(x + 8, y + 8, z), p(x + w + 14, y + 8, z), p(x + w + 14, y + d + 14, z), p(x + 8, y + d + 14, z)];
  const [cx, cy] = p(x + w / 2, y + d / 2, z + h);
  return (
    <g className={`iso-box t-${tone}${ghost ? " is-ghost" : ""}${className ? ` ${className}` : ""}`}>
      {shadow && <polygon className="iso-shadow" points={pts(S)} />}
      <polygon className="f-l" points={pts(L)} />
      <polygon className="f-r" points={pts(R)} />
      <polygon className="f-t" points={pts(T)} />
      <polygon className="f-sheen" points={pts(T)} />
      {top != null && (
        <text
          className="iso-top"
          transform={`matrix(${C},0.5,${-C},0.5,${cx.toFixed(1)},${cy.toFixed(1)})`}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={topSize}
        >
          {top}
        </text>
      )}
    </g>
  );
}

/** Content drawn flat on a box's front-left (+y) face, in that face's own x/z coordinates. */
export function OnFace({ x, y, z, children }: { x: number; y: number; z: number; children: ReactNode }) {
  const [sx, sy] = p(x, y, z);
  return <g transform={`matrix(${C},0.5,0,1,${sx.toFixed(1)},${sy.toFixed(1)})`}>{children}</g>;
}

/** Text lying flat on a top surface at height z, running along world x. */
export function Engrave({ x, y, z, size = 24, children }: { x: number; y: number; z: number; size?: number; children: ReactNode }) {
  const [sx, sy] = p(x, y, z);
  return (
    <text
      className="iso-engrave"
      transform={`matrix(${C},0.5,${-C},0.5,${sx.toFixed(1)},${sy.toFixed(1)})`}
      textAnchor="middle"
      dominantBaseline="central"
      fontSize={size}
    >
      {children}
    </text>
  );
}

/** A ring on the floor (a world-space circle). */
export function Ring({ cx, cy, r, className }: { cx: number; cy: number; r: number; className?: string }) {
  const [x, y] = p(cx, cy);
  return <ellipse className={className ?? "iso-ring"} cx={x} cy={y} rx={r * C * Math.SQRT2} ry={r * 0.5 * Math.SQRT2} />;
}

/** A straight path through world points, with an arrowhead and a moving dash. */
export function Flow({
  path,
  tone,
  arrow = true,
  still,
  className,
}: {
  path: Pt[];
  tone: Tone;
  arrow?: boolean;
  still?: boolean;
  className?: string;
}) {
  const d = path
    .map(([x, y, z = 0], i) => {
      const [sx, sy] = p(x, y, z);
      return `${i ? "L" : "M"}${sx.toFixed(1)} ${sy.toFixed(1)}`;
    })
    .join("");
  return (
    <path
      className={`iso-flow t-${tone}${still ? " is-still" : ""}${className ? ` ${className}` : ""}`}
      d={d}
      markerEnd={arrow ? `url(#iso-arrow-${tone})` : undefined}
    />
  );
}

/** A path in plain screen coordinates (for straight runs beside a vertical layout). */
export function ScreenFlow({ points, tone, still, className }: { points: [number, number][]; tone: Tone; still?: boolean; className?: string }) {
  const d = points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  return (
    <path
      className={`iso-flow t-${tone}${still ? " is-still" : ""}${className ? ` ${className}` : ""}`}
      d={d}
      markerEnd={`url(#iso-arrow-${tone})`}
    />
  );
}

/** An arc that jumps between two world points, lifted above them on screen. */
export function Hop({ from, to, lift = 70, tone, still }: { from: Pt; to: Pt; lift?: number; tone: Tone; still?: boolean }) {
  const [x1, y1] = p(from[0], from[1], from[2] ?? 0);
  const [x2, y2] = p(to[0], to[1], to[2] ?? 0);
  const mx = (x1 + x2) / 2;
  const my = Math.min(y1, y2) - lift;
  return (
    <path
      className={`iso-flow t-${tone}${still ? " is-still" : ""}`}
      d={`M${x1.toFixed(1)} ${y1.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`}
      markerEnd={`url(#iso-arrow-${tone})`}
    />
  );
}

/** A flat label: bold title plus short lines, anchored to a world point and nudged on screen. */
export function Tag({
  at,
  dx = 0,
  dy = 0,
  title,
  lines = [],
  anchor = "start",
  lead,
  tone,
  lh = 19,
}: {
  at: Pt;
  dx?: number;
  dy?: number;
  title: ReactNode;
  lines?: ReactNode[];
  anchor?: "start" | "middle" | "end";
  lead?: boolean;
  tone?: Tone;
  lh?: number;
}) {
  const [x0, y0] = p(at[0], at[1], at[2] ?? 0);
  const x = x0 + dx;
  const y = y0 + dy;
  return (
    <g className={`iso-tag${tone ? ` t-${tone}` : ""}`}>
      {lead && <line className="iso-lead" x1={x0} y1={y0} x2={x} y2={dy < 0 ? y + 6 + lines.length * lh : y - lh} />}
      <text x={x} y={y} textAnchor={anchor}>
        <tspan className="iso-tag-title">{title}</tspan>
        {lines.map((l, i) => (
          <tspan key={i} className="iso-tag-line" x={x} dy={i === 0 ? lh + 3 : lh}>
            {l}
          </tspan>
        ))}
      </text>
    </g>
  );
}

/** A small rounded status pill at a world point (centred). */
export function Pill({
  at,
  dx = 0,
  dy = 0,
  text,
  tone,
  scale = 1,
}: {
  at: Pt;
  dx?: number;
  dy?: number;
  text: string;
  tone: Tone;
  scale?: number;
}) {
  const [x0, y0] = p(at[0], at[1], at[2] ?? 0);
  const w = (text.length * 8.4 + 24) * scale;
  const hh = 14 * scale;
  const x = x0 + dx;
  const y = y0 + dy;
  return (
    <g className={`iso-pill t-${tone}`}>
      <rect x={x - w / 2} y={y - hh} width={w} height={hh * 2} rx={hh} />
      <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fontSize={15 * scale}>
        {text}
      </text>
    </g>
  );
}

/** The figure around one diagram: heading, the drawing, and the same story as numbered steps. */
export function IsoFigure({
  id,
  title,
  summary,
  viewBox,
  label,
  steps,
  note,
  children,
  mobile,
  mobileViewBox,
}: {
  id?: string;
  title: string;
  summary: ReactNode;
  viewBox: string;
  label: string;
  steps: ReactNode[];
  note?: ReactNode;
  children: ReactNode;
  mobile?: ReactNode;
  mobileViewBox?: string;
}) {
  return (
    <figure id={id} className="iso-figure">
      <div className="iso-head">
        <h3>{title}</h3>
        <p>{summary}</p>
      </div>
      <div className="iso-stage">
        <div className="iso-scroll">
          <svg className={mobile ? "iso-svg is-wide" : "iso-svg"} viewBox={viewBox} role="img" aria-label={label}>
            {children}
          </svg>
          {mobile && (
            <svg className="iso-svg is-narrow" viewBox={mobileViewBox} role="img" aria-label={label}>
              {mobile}
            </svg>
          )}
        </div>
      </div>
      <figcaption className="iso-caption">
        <ol className="iso-steps">
          {steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
        {note && <p className="iso-note">{note}</p>}
      </figcaption>
    </figure>
  );
}
