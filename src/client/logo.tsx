// Original chain-link mark: two interlocked rounded links.
export const Logo = ({ size }: { size: number }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="logo">
    <g transform="rotate(-40 32 32)" fill="none" strokeWidth="7" strokeLinecap="round">
      <rect x="5" y="22" width="31" height="20" rx="10" stroke="#ff4500" />
      <rect x="28" y="22" width="31" height="20" rx="10" stroke="#f2f5f6" />
      <path d="M36 32 A10 10 0 0 1 26 42" stroke="#ff4500" />
    </g>
  </svg>
);
