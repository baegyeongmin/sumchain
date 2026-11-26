// Thin wrapper over @devvit/web/client with fallbacks so the same code runs in the
// local standalone preview (no `devvit` global there).
import {
  getShareData,
  navigateTo,
  requestExpandedMode,
  showLoginPrompt,
  showShareSheet,
  showToast as devvitToast,
} from '@devvit/web/client';
import type { ChallengeData } from '../shared/api';

export const inDevvit = 'devvit' in globalThis;

/** Play button → expanded game view. Must be called from a click handler. */
export const expandGame = (e: MouseEvent): void => {
  try {
    if (!inDevvit) throw new Error('local preview');
    requestExpandedMode(e, 'game');
  } catch {
    location.href = `game.html${location.search}`;
  }
};

/** Archive bridge: open another post (t3_…). Locally: today's board is the page without ?date=. */
export const openPost = (t3Id: string): void => {
  if (inDevvit) {
    navigateTo(`https://www.reddit.com/comments/${t3Id.replace(/^t3_/, '')}`);
    return;
  }
  const user = new URLSearchParams(location.search).get('user');
  location.href = location.pathname + (user ? `?user=${encodeURIComponent(user)}` : '');
};

let toastEl: HTMLDivElement | null = null;
let toastTimer = 0;
export const showToast = (text: string): void => {
  if (inDevvit) {
    try {
      devvitToast(text);
      return;
    } catch {
      // fall through to the DOM toast
    }
  }
  toastEl ??= document.body.appendChild(document.createElement('div'));
  toastEl.className = 'toast show';
  toastEl.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl?.classList.remove('show'), 2200);
};

export const loginPrompt = (): void => {
  try {
    if (!inDevvit) throw new Error('local preview');
    showLoginPrompt();
  } catch {
    showToast('Log in on reddit.com to get ranked');
  }
};

const isChallenge = (x: unknown): x is ChallengeData =>
  typeof x === 'object' &&
  x !== null &&
  'c' in x &&
  typeof x.c === 'string' &&
  x.c.length > 0 &&
  's' in x &&
  typeof x.s === 'number' &&
  'd' in x &&
  typeof x.d === 'string';

/** Challenge this view was opened with: share-sheet data on Reddit, ?challenger= locally. */
export const readChallenge = (): ChallengeData | null => {
  if (!inDevvit) {
    const c = new URLSearchParams(location.search).get('challenger');
    return c ? { c, s: 0, d: '' } : null;
  }
  try {
    const raw = getShareData();
    const data: unknown = raw ? JSON.parse(raw) : null;
    return isChallenge(data) ? data : null;
  } catch {
    return null;
  }
};

export const share = async (data: ChallengeData, text: string): Promise<void> => {
  if (inDevvit) {
    try {
      await showShareSheet({ data: JSON.stringify(data), title: 'SumChain challenge', text });
      return;
    } catch {
      // fall back to the clipboard
    }
  }
  showToast((await copyText(text)) ? 'Challenge copied: paste it to a friend!' : "Couldn't copy, sorry");
};

export const lsGet = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
export const lsSet = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage blocked (sandboxed iframe): settings just won't persist
  }
};

export const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // iframe without clipboard permission → legacy path (which can itself throw in a strict iframe)
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
};
