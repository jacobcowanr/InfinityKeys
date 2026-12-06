// The wave between two coloured bands. `color` is the band that comes next.
export function Curve({ color }: { color: string }) {
  return (
    <svg className="curve" viewBox="0 0 1440 90" preserveAspectRatio="none" aria-hidden="true">
      <path
        d="M0 90V46C180 78 340 8 560 22C820 38 980 86 1200 48C1320 28 1388 18 1440 26V90Z"
        fill={color}
      />
    </svg>
  );
}
