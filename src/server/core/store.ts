export type SortedMember = { member: string; score: number };

// zRank and zRange use descending score order (zero-based ranks), including ties.
export type Store = {
  get: (key: string) => Promise<string | undefined>;
  set: (key: string, value: string) => Promise<void>;
  setIfAbsent: (key: string, value: string) => Promise<boolean>;
  del: (key: string) => Promise<void>;
  incrBy: (key: string, n: number) => Promise<number>; // atomic counter
  zAdd: (key: string, member: SortedMember) => Promise<void>;
  zScore: (key: string, member: string) => Promise<number | undefined>;
  zRank: (key: string, member: string) => Promise<number | undefined>;
  zCard: (key: string) => Promise<number>;
  zRange: (key: string, start: number, stop: number) => Promise<SortedMember[]>;
  zCountBelow: (key: string, score: number) => Promise<number>; // members scoring strictly below
};

export const memoryStore = (): Store => {
  const values = new Map<string, string>();
  const sets = new Map<string, Map<string, number>>();
  const sorted = (key: string): SortedMember[] =>
    [...(sets.get(key) ?? [])]
      .map(([member, score]) => ({ member, score }))
      .sort(
        (a, b) =>
          b.score - a.score ||
          (a.member < b.member ? 1 : a.member > b.member ? -1 : 0)
      );
  return {
    get: async (key) => values.get(key),
    set: async (key, value) => {
      values.set(key, value);
    },
    setIfAbsent: async (key, value) => {
      if (values.has(key)) return false;
      values.set(key, value);
      return true;
    },
    del: async (key) => {
      values.delete(key);
    },
    incrBy: async (key, n) => {
      const next = Number(values.get(key) ?? 0) + n;
      values.set(key, String(next));
      return next;
    },
    zAdd: async (key, { member, score }) => {
      let set = sets.get(key);
      if (!set) {
        set = new Map();
        sets.set(key, set);
      }
      set.set(member, score);
    },
    zScore: async (key, member) => sets.get(key)?.get(member),
    zRank: async (key, member) => {
      const rank = sorted(key).findIndex((entry) => entry.member === member);
      return rank < 0 ? undefined : rank;
    },
    zCard: async (key) => sets.get(key)?.size ?? 0,
    zRange: async (key, start, stop) =>
      sorted(key).slice(start, stop < 0 ? undefined : stop + 1),
    zCountBelow: async (key, score) =>
      [...(sets.get(key)?.values() ?? [])].filter((v) => v < score).length,
  };
};
