/**
 * Counts what the local player does during a match, and at the end turns it into XP, lifetime
 * stats, personal bests, medals, codex entries and weekly-challenge progress.
 */

import type { GameMode, MapId, PlayerRanking, PlayerState, SimEvent } from '@shared/types';
import { unlockedWeapons, type WeaponId } from '@shared/weapons';
import { codexCount, MEDAL_RANK, medalFor, relicName, today, weekId, weeklyChallenges } from './content';
import { emptyStats, levelOf, progress, type Medal, type Stats } from './profile';

export interface MatchSummary {
  xp: number;
  breakdown: Array<[string, number]>;
  xpBefore: number;
  levelBefore: number;
  levelAfter: number;
  unlocked: WeaponId[];
  finishTime: number | null;
  prevBest: number | null;
  newBest: boolean;
  medal: Medal | null;
  newMedal: boolean;
  codexNew: string[];
  codexTotal: number;
  challengesDone: string[];
}

export interface MatchInfo {
  mapId: MapId;
  mode: GameMode;
  /** Daily Lake: personal best is kept under its own key */
  daily?: string;
}

class MatchTracker {
  private info: MatchInfo | null = null;
  private counts: Stats = emptyStats();
  private relicsTaken: number[] = [];
  /** Day of the Daily Lake run that just finished (null for other matches) */
  public lastDaily: string | null = null;

  start(info: MatchInfo): void {
    this.info = info;
    this.counts = emptyStats();
    this.relicsTaken = [];
  }

  get current(): MatchInfo | null {
    return this.info;
  }

  onEvents(events: SimEvent[], localId: string): void {
    if (!this.info) return;
    const c = this.counts;
    for (const ev of events) {
      const mine = ev.playerId === localId;
      switch (ev.type) {
        case 'takedown':
          if (mine) c.takedowns++;
          break;
        case 'beast_down':
          if (mine) c.beasts++;
          break;
        case 'boss_repelled':
          // everyone who fought it counts; checked against their damage at the end
          c.leviathans = -1;
          break;
        case 'creature':
          if (mine) c.creatures++;
          break;
        case 'close_call':
          if (mine) {
            c.closeCalls++;
            if (ev.dir === 1) c.wavesJumped++;
          }
          break;
        case 'relic':
          if (mine && typeof ev.dir === 'number' && !this.relicsTaken.includes(ev.dir)) this.relicsTaken.push(ev.dir);
          break;
      }
    }
  }

  /** Match over: bank everything, return what to show on the results screen. */
  finish(rankings: PlayerRanking[], local: PlayerState | undefined, localId: string | null): MatchSummary | null {
    const info = this.info;
    this.info = null;
    this.lastDaily = info?.daily ?? null;
    if (!info || !localId) return null;
    const me = rankings.find((r) => r.id === localId);
    if (!me) return null;

    const profile = progress.profile;
    const xpBefore = profile.xp;
    const levelBefore = levelOf(xpBefore);
    const breakdown: Array<[string, number]> = [['Played', 20]];
    const finished = me.finishTime !== null;
    if (finished) breakdown.push(['Crossed', 40]);
    if (me.rank <= 3 && (finished || info.mode === 'last_survivor')) breakdown.push([`Placed ${me.rank}${['st', 'nd', 'rd'][me.rank - 1]}`, [40, 25, 15][me.rank - 1]]);
    if (me.relics) breakdown.push([`Relics ×${me.relics}`, me.relics * 10]);
    if (me.bounty) breakdown.push(['Bounty', Math.min(100, Math.round(me.bounty / 5))]);
    if (this.counts.takedowns) breakdown.push([`Takedowns ×${this.counts.takedowns}`, this.counts.takedowns * 20]);
    if (this.counts.beasts) breakdown.push(['Beast slain', 60]);
    const foughtLeviathan = this.counts.leviathans === -1 && (local?.bossDamage ?? 0) > 0;
    if (foughtLeviathan) breakdown.push(['Leviathan driven off', 40]);
    const day = today();
    if (profile.lastPlayed !== day) breakdown.push(['First match today', 50]);

    // stats
    const s = profile.stats;
    const add: Stats = {
      matches: 1,
      finishes: finished ? 1 : 0,
      wins: me.rank === 1 ? 1 : 0,
      relics: me.relics,
      bounty: me.bounty,
      takedowns: this.counts.takedowns,
      beasts: this.counts.beasts,
      leviathans: foughtLeviathan ? 1 : 0,
      creatures: this.counts.creatures,
      wavesJumped: this.counts.wavesJumped,
      closeCalls: this.counts.closeCalls,
    };

    // weekly challenges (the week rolls over on Mondays)
    const week = weekId();
    const weekly = profile.weekly.week === week ? profile.weekly : { week, base: { ...s }, done: [] as string[] };
    const challengesDone: string[] = [];
    for (const c of weeklyChallenges(week)) {
      if (weekly.done.includes(c.id)) continue;
      const progressNow = s[c.stat] + add[c.stat] - weekly.base[c.stat];
      if (progressNow >= c.target) {
        weekly.done.push(c.id);
        challengesDone.push(c.text);
        breakdown.push([`Challenge: ${c.text}`, c.xp]);
      }
    }

    // personal best + medal (procedural maps change every match: only the Daily Lake keeps a best)
    const key = info.daily ? `daily:${info.daily}` : info.mapId === 'procedural' ? null : `${info.mapId}:${info.mode}`;
    const prevBest = key ? profile.best[key] ?? null : null;
    const newBest = !!key && finished && (prevBest === null || me.finishTime! < prevBest);
    const medal = medalFor(info.mode, me.finishTime, me.survivalTime);
    const prevMedal = key ? profile.medals[key] : undefined;
    const newMedal = !!key && !!medal && (!prevMedal || MEDAL_RANK[medal] > MEDAL_RANK[prevMedal]);

    // codex
    const codexKey = info.daily ? 'procedural' : info.mapId;
    const before = profile.codex[codexKey] ?? 0;
    let after = before;
    for (const i of this.relicsTaken) after |= 1 << i;
    const codexNew = this.relicsTaken.filter((i) => !(before & (1 << i))).map((i) => relicName(codexKey, i));
    if (codexNew.length) breakdown.push([`Codex ×${codexNew.length}`, codexNew.length * 15]);

    const xp = breakdown.reduce((n, [, v]) => n + v, 0);
    progress.update((p) => {
      p.xp += xp;
      for (const k of Object.keys(add) as Array<keyof Stats>) p.stats[k] += add[k];
      p.weekly = weekly;
      p.lastPlayed = day;
      if (newBest && key) p.best[key] = Math.round(me.finishTime! * 100) / 100;
      if (newMedal && key) p.medals[key] = medal!;
      p.codex[codexKey] = after;
    });
    const levelAfter = levelOf(xpBefore + xp);
    const had = new Set(unlockedWeapons(levelBefore));
    return {
      xp,
      breakdown,
      xpBefore,
      levelBefore,
      levelAfter,
      unlocked: unlockedWeapons(levelAfter).filter((w) => !had.has(w)),
      finishTime: me.finishTime,
      prevBest,
      newBest,
      medal,
      newMedal,
      codexNew,
      codexTotal: codexCount(progress.profile.codex),
      challengesDone,
    };
  }
}

export const matchTracker = new MatchTracker();

