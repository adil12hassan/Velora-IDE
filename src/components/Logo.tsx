/**
 * Velora's mark: two ribbons of light meeting at a point, with a small
 * star where the second ribbon begins. Drawn once, used everywhere -
 * the window, the welcome, the app icon.
 */
export function VeloraMark({ size = 34 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      role="img"
      aria-label="Velora"
      style={{ flex: "none", filter: "drop-shadow(0 6px 14px rgba(20,16,50,0.35))" }}
    >
      <defs>
        <linearGradient id="velora-tile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#262a44" />
          <stop offset="0.55" stopColor="#161a2c" />
          <stop offset="1" stopColor="#0d0f1c" />
        </linearGradient>
        <linearGradient id="velora-a" x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor="#c4b5fd" />
          <stop offset="1" stopColor="#7c6cf0" />
        </linearGradient>
        <linearGradient id="velora-b" x1="1" y1="0" x2="0.6" y2="1">
          <stop offset="0" stopColor="#f2d5a7" />
          <stop offset="0.5" stopColor="#e8a2b4" />
          <stop offset="1" stopColor="#8b7cf6" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="96" height="96" rx="27" fill="url(#velora-tile)" />
      <rect
        x="2.75"
        y="2.75"
        width="94.5"
        height="94.5"
        rx="26"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.16"
      />
      <path
        d="M27 27 L50 74"
        fill="none"
        stroke="url(#velora-a)"
        strokeWidth="10.5"
        strokeLinecap="round"
      />
      <path
        d="M73 27 L50 74"
        fill="none"
        stroke="url(#velora-b)"
        strokeWidth="10.5"
        strokeLinecap="round"
        strokeOpacity="0.92"
      />
      <path
        d="M73 13.5 C74 17.5 75.5 19 79.5 20 C75.5 21 74 22.5 73 26.5 C72 22.5 70.5 21 66.5 20 C70.5 19 72 17.5 73 13.5 Z"
        fill="#f4dcb0"
      />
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
