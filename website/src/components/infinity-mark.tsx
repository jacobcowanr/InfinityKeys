import { useId } from "react";

export const MARK_PATH =
  "M150 86C150 40 64 40 64 86C64 132 150 132 150 86C150 40 236 40 236 86C236 132 150 132 150 86";

const BIT =
  "M0 0h28v10h-8v8h-6v-8H6v12H0V10H0z";

type MarkProps = {
  className?: string;
  title?: string;
};

export function InfinityMark({ className, title }: MarkProps) {
  const grad = `ik${useId().replace(/:/g, "")}`;
  return (
    <svg
      className={className}
      viewBox="0 0 300 180"
      role={title ? "img" : "presentation"}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <defs>
        <linearGradient id={grad} x1="40" y1="86" x2="260" y2="86" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3178E2" />
          <stop offset="48%" stopColor="#5754DA" />
          <stop offset="100%" stopColor="#893AD9" />
        </linearGradient>
      </defs>
      <path
        d={MARK_PATH}
        fill="none"
        stroke={`url(#${grad})`}
        strokeWidth="22"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path fill={`url(#${grad})`} d={BIT} transform="translate(86 122)" />
      <path fill={`url(#${grad})`} d={BIT} transform="translate(186 122)" />
    </svg>
  );
}
