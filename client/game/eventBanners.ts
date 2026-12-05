import type { SimEvent } from '@shared/types';

export type BannerTone = 'danger' | 'success';

/** The banner (if any) a simulation event shows the local player. Shared by local and online play. */
export function bannerForEvent(ev: SimEvent, localId: string | null): [string, BannerTone, number] | null {
  if (!localId) return null;
  // Lake-wide events everyone sees
  switch (ev.type) {
    case 'boss_rise':
      return [ev.playerId === localId ? 'GATE OPEN · THE LEVIATHAN WAKES' : 'THE LEVIATHAN WAKES · RUN!', 'danger', 2600];
    case 'tide_warn':
      return [`TIDAL WAVE ${ev.dir && ev.dir > 0 ? '→' : '←'} JUMP IT!`, 'danger', 2000];
    case 'beast_rise':
      return ['A LEGENDARY BEAST SURFACES · HUNT IT!', 'danger', 2600];
    case 'beast_down':
      return [ev.playerId === localId ? 'YOU SLEW THE BEAST · +300' : 'THE BEAST IS SLAIN', 'success', 2600];
    case 'boss_repelled':
      return [ev.playerId === localId ? 'YOU DROVE OFF THE LEVIATHAN · +150' : 'THE LEVIATHAN IS DRIVEN OFF', 'success', 2600];
    default:
      break;
  }
  if (ev.playerId !== localId) return null;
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
    case 'grinner_hunt':
      return ['IT STOOD UP - GET OUT NOW!', 'danger', 1200];
    case 'grinner_grab':
      return ['THE GRINNER HAS YOU', 'danger', 2200];
    case 'checkpoint':
      return ['CHECKPOINT ACTIVATED!', 'success', 1600];
    case 'finish':
      return ['SHORE REACHED!', 'success', 2200];
    case 'relic':
      return ['RELIC FOUND', 'success', 1500];
    case 'gate_open':
      return ['YOUR GATE IS OPEN · RUN FOR THE SHORE', 'success', 2200];
    case 'boss_catch':
      return ['THE LEVIATHAN TOOK YOU', 'danger', 2200];
    case 'tide_hit':
      return ['SWEPT AWAY!', 'danger', 1300];
    case 'whirl_drown':
      return ['DRAGGED UNDER BY THE WHIRLPOOL', 'danger', 1800];
    case 'bounty':
      return ev.dir && ev.dir >= 10 ? [`BOUNTY +${ev.dir}`, 'success', 1400] : null;
    case 'takedown':
      return ['TAKEDOWN! · +100', 'success', 2000];
    case 'creature':
      return ['CATCH +5', 'success', 900];
    case 'close_call':
      return [ev.dir === 1 ? 'CLOSE CALL · WAVE JUMPED +5' : ev.dir === 2 ? 'CLOSE CALL · GOT AWAY +5' : 'CLOSE CALL · DODGED +5', 'success', 1300];
    case 'combo':
      return [`COMBO ×${ev.dir} · BONUS`, 'success', 1500];
    default:
      return null;
  }
}
