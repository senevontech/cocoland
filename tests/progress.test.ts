import { describe, expect, it } from 'vitest';
import { codexCount, medalFor, weekId, weeklyChallenges } from '../client/progress/content';
import { dailySeed, mergeProfiles } from '../client/progress/cloud';
import { levelOf, normalise, xpForLevel } from '../client/progress/profile';

describe('Progression', () => {
  it('levels: 100 more XP each step', () => {
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(2)).toBe(100);
    expect(xpForLevel(3)).toBe(300);
    expect(levelOf(0)).toBe(1);
    expect(levelOf(299)).toBe(2);
    expect(levelOf(300)).toBe(3);
  });

  it('medals by finish time, or survival time in Last Survivor', () => {
    expect(medalFor('race_survival', 80, 80)).toBe('gold');
    expect(medalFor('race_survival', 120, 120)).toBe('silver');
    expect(medalFor('race_survival', 200, 200)).toBe('bronze');
    expect(medalFor('race_survival', null, 300)).toBeNull();
    expect(medalFor('last_survivor', null, 121)).toBe('gold');
  });

  it('weekly challenges are 3, the same for everyone in a week, and rotate', () => {
    const a = weeklyChallenges('2026-W49');
    expect(a).toHaveLength(3);
    expect(new Set(a.map((c) => c.id)).size).toBe(3);
    expect(weeklyChallenges('2026-W49')).toEqual(a);
    const weeks = ['2026-W50', '2026-W51', '2026-W52', '2027-W01'].map((w) => weeklyChallenges(w).map((c) => c.id).join());
    expect(new Set(weeks).size).toBeGreaterThan(1);
    expect(weekId(new Date(2026, 11, 5))).toBe('2026-W49');
  });

  it('the Daily Lake seed is fixed per day', () => {
    expect(dailySeed('2026-12-05')).toBe(dailySeed('2026-12-05'));
    expect(dailySeed('2026-12-05')).not.toBe(dailySeed('2026-12-06'));
  });

  it('merging two copies of a profile never loses progress', () => {
    const device = normalise({
      xp: 900,
      stats: { matches: 12, takedowns: 4 },
      best: { 'emerald_lagoon:race_survival': 101.5, 'storm_reach:race_survival': 150 },
      medals: { 'emerald_lagoon:race_survival': 'silver' },
      codex: { emerald_lagoon: 0b00011 },
      updatedAt: 200,
    });
    const cloud = normalise({
      xp: 700,
      stats: { matches: 15, takedowns: 2 },
      best: { 'emerald_lagoon:race_survival': 98.2 },
      medals: { 'emerald_lagoon:race_survival': 'gold' },
      codex: { emerald_lagoon: 0b10100, poolrooms: 1 },
      updatedAt: 100,
    });
    const m = mergeProfiles(device, cloud);
    expect(m.xp).toBe(900);
    expect(m.stats.matches).toBe(15);
    expect(m.stats.takedowns).toBe(4);
    expect(m.best['emerald_lagoon:race_survival']).toBe(98.2);
    expect(m.best['storm_reach:race_survival']).toBe(150);
    expect(m.medals['emerald_lagoon:race_survival']).toBe('gold');
    expect(m.codex.emerald_lagoon).toBe(0b10111);
    expect(codexCount(m.codex)).toBe(5);
  });
});
