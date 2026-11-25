import { useState } from 'react';
import { avatarFallback } from './initials';

// 20px circle: Snoovatar when available, else a colored initial (also if the image fails to load).
export const Avatar = ({ username, url }: { username: string; url: string | undefined }) => {
  const [failed, setFailed] = useState(false);
  if (url && !failed)
    return <img className="lb-avatar" src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
  const { letter, hue } = avatarFallback(username);
  return (
    <span className="lb-avatar initial" style={{ background: `hsl(${hue} 55% 42%)` }} aria-hidden="true">
      {letter}
    </span>
  );
};
