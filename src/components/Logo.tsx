/**
 * Velora's mark: a V made of two frosted-glass panels, iris violet on
 * the left and jade on the right, meeting over a small amber cursor
 * point on a deep ink tile. The same artwork lives in
 * public/velora.svg, which generates every app icon.
 */
export function VeloraMark({ size = 34 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      role="img"
      aria-label="Velora"
      style={{ flex: "none", filter: "drop-shadow(0 6px 14px rgba(20,16,50,0.35))" }}
    >
      <rect width="512" height="512" rx="116" fill="#0B1B33" />
      <path d="M352 96h92L292 416h-44L352 96Z" fill="#8FC7B8" />
      <path d="M68 96h92l128 320H184L68 96Z" fill="#A79BE0" />
      <circle cx="300" cy="416" r="17" fill="#F2A93B" />
    </svg>
  );
}

export function Wordmark({ size = 19 }: { size?: number }) {
  return (
    <span
      className="font-display"
      style={{
        fontSize: size,
        fontWeight: 560,
        letterSpacing: "0.01em",
        lineHeight: 1,
        fontVariationSettings: '"opsz" 40, "SOFT" 40',
      }}
    >
      Velora
    </span>
  );
}
