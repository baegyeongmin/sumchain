import type {
  CommentRequest,
  CommentResponse,
  FlairRequest,
  FlairResponse,
  InitResponse,
  LeaderboardResponse,
  RunResponse,
  StartRequest,
  StartResponse,
  SubmitRequest,
  SubmitResponse,
  SubscribeRequest,
  SubscribeResponse,
  TwistRequest,
  TwistResponse,
} from '../shared/api';
import { readChallenge } from './platform';

/** The server answered with an error status: its message is the truth, retrying won't help. */
export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Local preview: forward ?user= / ?date= from the page URL to the API (plus any extra params).
const forwarded = (extra: Record<string, string> = {}): string => {
  const page = new URLSearchParams(location.search);
  const out = new URLSearchParams();
  for (const k of ['user', 'date']) {
    const v = page.get(k);
    if (v) out.set(k, v);
  }
  for (const [k, v] of Object.entries(extra)) out.set(k, v);
  const s = out.toString();
  return s ? `?${s}` : '';
};

const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

/** /api/init gets extra headroom for cold starts; everything else keeps the short timeout. */
export const INIT_TIMEOUT_MS = 15_000;

const call = async <T>(path: string, body?: unknown, extra?: Record<string, string>, timeoutMs = 8000): Promise<T> => {
  const signal = AbortSignal.timeout(timeoutMs);
  const res = await fetch(path + forwarded(extra), body === undefined ? { signal } : { ...post(body), signal });
  if (!res.ok) {
    const err: unknown = await res.json().catch(() => null);
    const msg =
      typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string'
        ? err.message
        : `HTTP ${res.status}`;
    throw new HttpError(res.status, msg);
  }
  return res.json();
};

export const fetchInit = () => {
  const challenge = readChallenge();
  return call<InitResponse>('/api/init', undefined, challenge ? { challenger: challenge.c } : {}, INIT_TIMEOUT_MS);
};
export const startRun = (req: StartRequest) => call<StartResponse>('/api/start', req);
export const submitRun = (req: SubmitRequest) => call<SubmitResponse>('/api/submit', req);
/** Page is going away mid-run: hand the partial run to the browser so it survives the unload. */
export const submitRunKeepalive = (req: SubmitRequest): void => {
  fetch('/api/submit' + forwarded(), { ...post(req), keepalive: true }).catch(() => undefined);
};
export const fetchLeaderboard = () => call<LeaderboardResponse>('/api/leaderboard');
export const postComment = (req: CommentRequest) => call<CommentResponse>('/api/comment', req);
export const setFlair = (req: FlairRequest) => call<FlairResponse>('/api/flair', req);
/** Toast after a flair toggle: an opt-in the server couldn't apply yet still needs feedback. */
export const flairToast = (r: FlairResponse): string =>
  !r.optIn ? 'Streak flair is off' : r.applied ? 'Streak flair is on' : (r.message ?? 'Saved. Flair shows after your next ranked run today.');
export const pickTwist = (req: TwistRequest) => call<TwistResponse>('/api/twist', req);
/** v2.1: another player's stored run for this post's date (ghost race / replay). */
export const fetchRun = (user: string) => call<RunResponse>('/api/run', undefined, { player: user });
export const subscribe = (req: SubscribeRequest) => call<SubscribeResponse>('/api/subscribe', req);
