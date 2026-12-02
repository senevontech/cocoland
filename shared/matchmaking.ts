/**
 * Online multiplayer matchmaking, decided independently by every searching player from the
 * same shared presence list (Supabase channel "cocoland-mm"), so no server is needed.
 *
 *  - Nobody is hosting: the player who has searched longest opens a room and becomes its host.
 *  - Someone is hosting an open room: everyone else joins the oldest such room.
 *  - Two hosts appeared at once (presence hadn't synced yet): the newer one, if still alone,
 *    folds its room and joins the older.
 *
 * The host waits MATCH_WAIT_MS for players, shown as a countdown, then starts with bots filling
 * the empty seats; it starts at once if the room fills up.
 */
export const MATCH_WAIT_MS = 30_000;
export const MATCH_MAX_PLAYERS = 8;
/** Racers in a public match once bots fill the empty seats */
export const MATCH_FILL_TO = 6;
/** Let presence sync before the first decision, so two players don't both open a room */
export const MATCH_SETTLE_MS = 1_500;
/** Don't join a room that is about to start: the join might not land in time */
export const MATCH_JOIN_MARGIN_MS = 3_000;

export interface SeekerPresence {
  key: string;
  /** When this player started searching (ms epoch) */
  since: number;
  role: 'seek' | 'host' | 'joining';
  /** Hosts: the room code, when it closes, how many are in, whether it still takes players */
  code?: string;
  closesAt?: number;
  n?: number;
  open?: boolean;
}

export type MatchDecision =
  | { kind: 'wait' }
  | { kind: 'host' }
  | { kind: 'join'; code: string }
  /** I'm hosting alone and an older room exists: fold mine and join that one */
  | { kind: 'merge'; code: string };

const older = (a: SeekerPresence, b: SeekerPresence) => a.since - b.since || a.key.localeCompare(b.key);

export function decideMatch(me: SeekerPresence, others: SeekerPresence[], now: number): MatchDecision {
  const openHosts = others
    .filter(
      (p) =>
        p.role === 'host' &&
        p.open === true &&
        typeof p.code === 'string' &&
        (p.closesAt ?? 0) - now > MATCH_JOIN_MARGIN_MS &&
        (p.n ?? 1) < MATCH_MAX_PLAYERS
    )
    .sort(older);

  if (me.role === 'seek') {
    if (openHosts.length) return { kind: 'join', code: openHosts[0].code! };
    const seekers = [me, ...others.filter((p) => p.role === 'seek')].sort(older);
    return seekers[0].key === me.key ? { kind: 'host' } : { kind: 'wait' };
  }

  if (me.role === 'host' && (me.n ?? 1) <= 1) {
    const elder = openHosts.find((h) => older(h, me) < 0);
    if (elder) return { kind: 'merge', code: elder.code! };
  }
  return { kind: 'wait' };
}

/** Mode and course for a public match: the server's job in a classic setup, the host's here. */
export function pickRotation<M extends string, C extends string>(modes: readonly M[], courses: readonly C[], rand = Math.random): { mode: M; mapId: C } {
  return {
    mode: modes[Math.floor(rand() * modes.length)],
    mapId: courses[Math.floor(rand() * courses.length)],
  };
}
