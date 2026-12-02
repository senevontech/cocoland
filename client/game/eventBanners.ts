import type { SimEvent } from '@shared/types';

export type BannerTone = 'danger' | 'success';

/** The banner (if any) a simulation event shows the local player. Shared by local and online play. */
export function bannerForEvent(ev: SimEvent, localId: string | null): [string, BannerTone, number] | null {
  if (!localId || ev.playerId !== localId) return null;
  switch (ev.type) {
    case 'water_catch':
      return ['LAKE MONSTER CAUGHT YOU!', 'danger', 1700];
    case 'monster_bite':
      return ev.dir ? ['BITTEN! GET OUT OF THE WATER', 'danger', 1300] : null;
    case 'serpent_strike':
      return ['YOU WOKE THE DEEP ONE', 'danger', 2200];
    case 'swim_start':
      return ['IN THE WATER - JUMP ONTO LAND!', 'danger', 1600];
    case 'tallman_hunt':
      return ['THEY SEE YOU - GET OUT!', 'danger', 1400];
    case 'tallman_grab':
      return ['THE TALL MAN HAS YOU', 'danger', 2200];
    case 'checkpoint':
      return ['CHECKPOINT ACTIVATED!', 'success', 1600];
    case 'finish':
      return ['SHORE REACHED!', 'success', 2200];
    default:
      return null;
  }
}
