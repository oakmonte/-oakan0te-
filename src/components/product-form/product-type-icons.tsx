// The two product types, as pictures: one shirt (a regular product) and three
// shirts in different colours and sizes (a product with variations). Drawn
// from lucide's shirt outline so they sit with the rest of the form's icons.

const SHIRT =
  "M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z";

export function OneShirtIcon({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path d={SHIRT} fill="#1f2937" stroke="#1f2937" strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  );
}

/** Small amber at the back left, medium blue at the back right, large dark
 *  in front; a white edge keeps the overlaps apart. */
export function ShirtVariantsIcon({ size = 30 }: { size?: number }) {
  const shirts = [
    { x: 0, y: 6, s: 0.6, fill: "#f59e0b" },
    { x: 16.5, y: 3, s: 0.72, fill: "#2151f5" },
    { x: 6.5, y: 9.5, s: 0.85, fill: "#1f2937" },
  ];
  return (
    <svg width={size} height={(size * 30) / 34} viewBox="0 0 34 30" aria-hidden>
      {shirts.map(({ x, y, s, fill }) => (
        <path
          key={fill}
          d={SHIRT}
          transform={`translate(${x} ${y}) scale(${s})`}
          fill={fill}
          stroke="#fff"
          strokeWidth={1.6 / s}
          strokeLinejoin="round"
          paintOrder="stroke"
        />
      ))}
    </svg>
  );
}
