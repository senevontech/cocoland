/**
 * One online room on Supabase Realtime (modelled on Senevon's GameRoom).
 *
 *  - Channel "cocoland:<CODE>": presence says who is in the room; the host's presence also
 *    carries the room settings (`meta`). Broadcast event "m" carries RoomMessage (start /
 *    snapshots / end) from the host to everyone.
 *  - Channel "cocoland:<CODE>:in:<clientId>" per guest: that guest's input, read only by the
 *    host. A room-wide broadcast would deliver every guest's input to every other guest, which
 *    multiplies Realtime's message count for nothing.
 *
 * Seats: host first, then guests in join order; anyone past 8 is turned away.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type { InputMessage, Packed, RoomMessage } from '@shared/netcode';
import type { PlayerInput } from '@shared/types';
import { getSupabase } from './supabase';

export type RoomStatus = 'connecting' | 'lobby' | 'error';

export interface RoomMe {
  userId: string | null;
  name: string;
  color: string;
  /** Hunting weapon brought into the match */
  weapon?: string;
  /** Player level (which weapons they carry) */
  level?: number;
}

export interface RoomPeer {
  clientId: string;
  userId: string | null;
  name: string;
  color: string;
  isHost: boolean;
  weapon: string;
  level: number;
}

export interface RoomEvents {
  onStatus: (status: RoomStatus, note?: string) => void;
  /** Seated players (host first) and the host's settings */
  onPeers: (peers: RoomPeer[], meta: Record<string, unknown>) => void;
  onMessage: (msg: RoomMessage) => void;
  /** Host only: a guest's input (and its own runner's position) */
  onInput?: (clientId: string, input: PlayerInput, kin?: Packed) => void;
}

interface Presence extends RoomMe {
  host: boolean;
  at: number;
  meta?: Record<string, unknown>;
}

const PREFIX = 'cocoland';
const SEATS = 8;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const NO_ROOM_WAIT = 4000;
const HEX = /^#[0-9a-f]{6}$/i;

export const newRoomCode = () =>
  Array.from({ length: 4 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.slice(0, n) : '');

export class RoomChannel {
  readonly clientId = rid();
  readonly isHost: boolean;
  readonly code: string;
  private sb: SupabaseClient | null = null;
  private channel: RealtimeChannel | null = null;
  /** Guest: my input channel. Host: one per guest. */
  private inputChannels = new Map<string, RealtimeChannel>();
  private peers: RoomPeer[] = [];
  private meta: Record<string, unknown>;
  private joinedAt = Date.now();
  private noRoomTimer = 0;
  private seated = false;
  private left = false;

  private constructor(isHost: boolean, code: string, private me: RoomMe, meta: Record<string, unknown>, private events: RoomEvents) {
    this.isHost = isHost;
    this.code = code;
    this.meta = meta;
  }

  static host(me: RoomMe, meta: Record<string, unknown>, events: RoomEvents): RoomChannel {
    const room = new RoomChannel(true, newRoomCode(), me, meta, events);
    void room.open();
    return room;
  }

  static join(code: string, me: RoomMe, events: RoomEvents): RoomChannel {
    const clean = code.trim().toUpperCase();
    const room = new RoomChannel(false, clean, me, {}, events);
    if (!/^[A-Z0-9]{4}$/.test(clean)) window.setTimeout(() => events.onStatus('error', 'Room codes are 4 characters.'), 0);
    else void room.open();
    return room;
  }

  get players(): RoomPeer[] {
    return this.peers;
  }

  get settings(): Record<string, unknown> {
    return this.meta;
  }

  private async open(): Promise<void> {
    this.events.onStatus('connecting');
    try {
      this.sb = await getSupabase();
    } catch (err) {
      this.fail((err as Error).message);
      return;
    }
    if (this.left) return;
    const ch = this.sb.channel(`${PREFIX}:${this.code}`, {
      config: { broadcast: { self: false }, presence: { key: this.clientId } },
    });
    this.channel = ch;
    ch.on('presence', { event: 'sync' }, () => this.onPresence());
    ch.on('broadcast', { event: 'm' }, ({ payload }) => {
      const msg = payload as RoomMessage;
      if (!msg || typeof msg.t !== 'string') return;
      if (msg.t === 'room-full') {
        if (msg.to === this.clientId) this.fail('That room is full.');
        return;
      }
      this.events.onMessage(msg);
    });
    ch.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        await this.track();
        if (this.isHost) {
          this.seated = true;
          this.events.onStatus('lobby');
        } else {
          this.openInput(this.clientId);
          this.noRoomTimer = window.setTimeout(() => {
            if (!this.peers.some((p) => p.isHost)) this.fail('No room found with that code.');
          }, NO_ROOM_WAIT);
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        if (!this.left) this.fail('Connection failed. Try again.');
      }
    });
  }

  /** Input channel for one guest (host: to read it; guest: to write to it). */
  private openInput(guestId: string): void {
    if (!this.sb || this.inputChannels.has(guestId)) return;
    const ch = this.sb.channel(`${PREFIX}:${this.code}:in:${guestId}`, { config: { broadcast: { self: false } } });
    if (this.isHost) {
      ch.on('broadcast', { event: 'in' }, ({ payload }) => {
        const msg = payload as InputMessage;
        if (msg?.t === 'in' && msg.i && typeof msg.i === 'object') this.events.onInput?.(guestId, msg.i, Array.isArray(msg.s) ? msg.s : undefined);
      });
    }
    ch.subscribe();
    this.inputChannels.set(guestId, ch);
  }

  private closeInput(guestId: string): void {
    const ch = this.inputChannels.get(guestId);
    if (!ch) return;
    this.inputChannels.delete(guestId);
    void this.sb?.removeChannel(ch);
  }

  private track() {
    const p: Presence = { ...this.me, host: this.isHost, at: this.joinedAt, meta: this.isHost ? this.meta : undefined };
    return this.channel?.track(p);
  }

  /** Host: change the settings guests see. */
  setMeta(meta: Record<string, unknown>): void {
    if (!this.isHost) return;
    this.meta = { ...this.meta, ...meta };
    void this.track();
  }

  private fail(note: string): void {
    this.events.onStatus('error', note);
    this.leave();
  }

  private onPresence(): void {
    const ch = this.channel;
    if (!ch) return;
    const state = ch.presenceState<Presence>();
    const all: Array<RoomPeer & { at: number; meta?: Record<string, unknown> }> = [];
    for (const [key, metas] of Object.entries(state)) {
      const p = metas[metas.length - 1];
      if (!p) continue;
      all.push({
        clientId: key,
        userId: clip(p.userId, 64) || null,
        name: clip(p.name, 16) || 'Explorer',
        color: HEX.test(String(p.color)) ? String(p.color) : '#678dc9',
        isHost: p.host === true,
        weapon: clip(p.weapon, 16) || 'harpoon',
        level: Math.max(1, Math.min(99, Math.floor(Number(p.level) || 1))),
        at: Number(p.at) || 0,
        meta: p.meta,
      });
    }
    const host = all.find((p) => p.isHost);
    if (!this.isHost && host?.meta && typeof host.meta === 'object') this.meta = host.meta;
    all.sort((a, b) => Number(b.isHost) - Number(a.isHost) || a.at - b.at || a.clientId.localeCompare(b.clientId));
    const seated = all.slice(0, SEATS);
    if (this.isHost) for (const extra of all.slice(SEATS)) this.send({ t: 'room-full', to: extra.clientId });
    this.peers = seated.map(({ clientId, userId, name, color, isHost, weapon, level }) => ({ clientId, userId, name, color, isHost, weapon, level }));

    if (this.isHost) {
      // read each seated guest's input; drop channels of guests who left
      const guests = new Set(this.peers.filter((p) => !p.isHost).map((p) => p.clientId));
      for (const id of guests) this.openInput(id);
      for (const id of [...this.inputChannels.keys()]) if (!guests.has(id)) this.closeInput(id);
    } else if (!this.seated && host && this.peers.some((p) => p.clientId === this.clientId)) {
      window.clearTimeout(this.noRoomTimer);
      this.seated = true;
      this.events.onStatus('lobby');
    } else if (this.seated && !host) {
      this.fail('The host left the room.');
      return;
    }
    this.events.onPeers([...this.peers], this.meta);
  }

  /** Host: a message to everyone in the room. */
  send(msg: RoomMessage): void {
    void this.channel?.send({ type: 'broadcast', event: 'm', payload: msg });
  }

  /** Guest: my input (and my runner's position), to the host only. */
  sendInput(input: PlayerInput, kin?: Packed): void {
    const ch = this.inputChannels.get(this.clientId);
    const msg: InputMessage = { t: 'in', i: input, s: kin };
    void ch?.send({ type: 'broadcast', event: 'in', payload: msg });
  }

  leave(): void {
    if (this.left) return;
    this.left = true;
    window.clearTimeout(this.noRoomTimer);
    for (const id of [...this.inputChannels.keys()]) this.closeInput(id);
    if (this.channel && this.sb) void this.sb.removeChannel(this.channel);
    this.channel = null;
  }
}
