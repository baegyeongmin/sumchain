// Thin wrapper over @devvit/web/client with fallbacks so the same code runs in the
// local standalone preview (no `devvit` global there).
import { requestExpandedMode, showToast as devvitToast } from '@devvit/web/client';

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
    // iframe without clipboard permission → legacy path
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
};
