import type { ReactNode } from 'react';

// UI chrome icons: 24-unit grid, 2px round stroke, currentColor, 1em. Always decorative.
const icon = (body: ReactNode) => {
  const Icon = () => (
    <svg
      className="ico"
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {body}
    </svg>
  );
  return Icon;
};

export const CopyIcon = icon(
  <>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M15 5.5V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h.5" />
  </>,
);

export const SwordsIcon = icon(
  <>
    <path d="M14.5 17.5 4 7V4h3l10.5 10.5M13 19l6-6M16 16l4 4" />
    <path d="M14.5 6.5 17 4h3v3l-2.5 2.5M5 14l4 4M7 17l-3 3" />
  </>,
);

export const CommentIcon = icon(<path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />);

export const TargetIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1" fill="currentColor" />
  </>,
);

const speaker = <path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" />;
export const SoundOnIcon = icon(
  <>
    {speaker}
    <path d="M15.5 9a4 4 0 0 1 0 6M18.5 6a8 8 0 0 1 0 12" />
  </>,
);
export const SoundOffIcon = icon(
  <>
    {speaker}
    <path d="m16 9 6 6m0-6-6 6" />
  </>,
);

export const GhostIcon = icon(
  <>
    <path d="M5 21V11a7 7 0 0 1 14 0v10l-2.3-1.8-2.4 1.8-2.3-1.8-2.3 1.8-2.4-1.8z" />
    <circle cx="9.5" cy="11" r="1" fill="currentColor" />
    <circle cx="14.5" cy="11" r="1" fill="currentColor" />
  </>,
);

export const FlameIcon = icon(
  <path d="M12 21.5c3.9 0 6.5-2.6 6.5-6.3 0-3.4-2.2-5.7-3.8-7.6-.3 1.8-1.2 3-2.4 3.5.1-3.3-1.2-6.2-3.8-8.6.1 3.8-4 6.5-4 12.7 0 3.7 3.4 6.3 7.5 6.3z" />,
);

export const SparkIcon = icon(<path d="M12 3c.6 4.6 2.4 6.4 7 7-4.6.6-6.4 2.4-7 7-.6-4.6-2.4-6.4-7-7 4.6-.6 6.4-2.4 7-7zM19 16v4m-2-2h4" />);

export const PlayersIcon = icon(
  <>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14a6.5 6.5 0 0 1 3.5 6" />
  </>,
);

export const PlayIcon = icon(<path d="M7 4.5v15L19 12z" fill="currentColor" />);

export const ChainIcon = icon(
  <>
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
    <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
  </>,
);

export const BoltIcon = icon(<path d="M13 2.5 4.5 13.5H12l-1 8 8.5-11H12z" />);

export const PauseIcon = icon(<path d="M8 5v14M16 5v14" />);

export const CloseIcon = icon(<path d="M6 6l12 12M18 6 6 18" />);

export const EyeIcon = icon(
  <>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
  </>,
);

export const JoinIcon = icon(<path d="M12 5v14M5 12h14" />);
