/**
 * "Online multiplayer" queue: every searching player sits in one presence channel
 * ("cocoland-mm") and runs the same decision (shared/matchmaking.ts) once a second.
 * The result is an ordinary room (RoomChannel) that the host starts on a timer.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { decideMatch, MATCH_SETTLE_MS, type SeekerPresence } from '@shared/matchmaking';
import { getSupabase } from './supabase';

export interface MatchmakerEvents {
  /** Nobody is hosting and I've searched longest: open a public room. */
  onHost: () => void;
  /** Join this open room. */
  onJoin: (code: string) => void;
  /** I'm hosting alone but an older room exists: fold mine, join that one. */
  onMerge: (code: string) => void;
  onError: (message: string) => void;
}

const CHANNEL = 'cocoland-mm';
const TICK_MS = 1000;
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export class Matchmaker {
  private readonly me: SeekerPresence = { key: rid(), since: Date.now(), role: 'seek' };
  private sb: SupabaseClient | null = null;
  private channel: RealtimeChannel | null = null;
  private others: SeekerPresence[] = [];
  private subscribedAt = 0;
  private timer = 0;
  /** Waiting for the session to act on the last decision */
  private busy = false;
  private left = false;

  constructor(private readonly events: MatchmakerEvents) {}

  async start(): Promise<void> {
    try {
      this.sb = await getSupabase();
    } catch (err) {
      this.events.onError((err as Error).message);
      return;
    }
    if (this.left) return;
    const ch = this.sb.channel(CHANNEL, { config: { presence: { key: this.me.key } } });
    this.channel = ch;
    ch.on('presence', { event: 'sync' }, () => {
      const list: SeekerPresence[] = [];
      for (const [key, metas] of Object.entries(ch.presenceState<SeekerPresence>())) {
        const p = metas[metas.length - 1];
        if (!p || key === this.me.key) continue;
        list.push({
          key,
          since: Number(p.since) || 0,
          role: p.role === 'host' || p.role === 'joining' ? p.role : 'seek',
          code: typeof p.code === 'string' && /^[A-Z0-9]{4}$/.test(p.code) ? p.code : undefined,
          closesAt: Number(p.closesAt) || undefined,
          n: Number(p.n) || undefined,
          open: p.open === true,
        });
      }
      this.others = list;
    });
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        this.subscribedAt = Date.now();
        void this.track();
      } else if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && !this.left) {
        this.events.onError('Could not reach matchmaking. Try again.');
      }
    });
    this.timer = window.setInterval(() => this.tick(), TICK_MS);
  }

  private track() {
    const { key: _key, ...payload } = this.me;
    return this.channel?.track(payload);
  }

  private tick(): void {
    if (this.busy || !this.subscribedAt || Date.now() - this.subscribedAt < MATCH_SETTLE_MS) return;
    const d = decideMatch(this.me, this.others, Date.now());
    if (d.kind === 'wait') return;
    this.busy = true;
    if (d.kind === 'host') this.events.onHost();
    else if (d.kind === 'join') {
      this.me.role = 'joining';
      void this.track();
      this.events.onJoin(d.code);
    } else {
      this.me.role = 'joining';
      this.me.open = false;
      void this.track();
      this.events.onMerge(d.code);
    }
  }

  /** My room is open: advertise it (call again whenever the head count changes). */
  setHosting(code: string, closesAt: number, n: number, open: boolean): void {
    Object.assign(this.me, { role: 'host', code, closesAt, n, open });
    this.busy = false;
    void this.track();
  }

  /** A join failed (room full / gone): search again. */
  setSeeking(): void {
    Object.assign(this.me, { role: 'seek', code: undefined, closesAt: undefined, n: undefined, open: undefined });
    this.busy = false;
    void this.track();
  }

  leave(): void {
    if (this.left) return;
    this.left = true;
    window.clearInterval(this.timer);
    if (this.channel && this.sb) void this.sb.removeChannel(this.channel);
    this.channel = null;
  }
}
