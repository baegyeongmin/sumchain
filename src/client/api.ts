import type {
  CommentRequest,
  CommentResponse,
  InitResponse,
  LeaderboardResponse,
  SubmitRequest,
  SubmitResponse,
} from '../shared/api';

// Local preview: forward ?user= / ?date= from the page URL to the API.
const forwarded = (): string => {
  const page = new URLSearchParams(location.search);
  const out = new URLSearchParams();
  for (const k of ['user', 'date']) {
    const v = page.get(k);
    if (v) out.set(k, v);
  }
  const s = out.toString();
  return s ? `?${s}` : '';
};

const call = async <T>(path: string, body?: unknown): Promise<T> => {
  const signal = AbortSignal.timeout(8000);
  const init: RequestInit =
    body === undefined
      ? { signal }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal };
  const res = await fetch(path + forwarded(), init);
  if (!res.ok) {
    const err: unknown = await res.json().catch(() => null);
    const msg =
      typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string'
        ? err.message
        : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return res.json();
};

export const fetchInit = () => call<InitResponse>('/api/init');
export const submitRun = (req: SubmitRequest) => call<SubmitResponse>('/api/submit', req);
export const fetchLeaderboard = () => call<LeaderboardResponse>('/api/leaderboard');
export const postComment = (req: CommentRequest) => call<CommentResponse>('/api/comment', req);
