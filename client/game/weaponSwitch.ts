import type { PlayerState } from '@shared/types';
import { weaponOf } from '@shared/weapons';

/**
 * Turn a switch request (number key = slot in what you carry, wheel / swap button = a step)
 * into the weapon to have in hand. `current` is the one already asked for, if any.
 */
export function resolveWeaponSwitch(
  local: PlayerState | undefined,
  current: string | undefined,
  req: { slot: number | null; step: number }
): string | undefined {
  if (!local || (req.slot === null && req.step === 0)) return current;
  const arsenal = local.arsenal?.length ? local.arsenal : [weaponOf(local.weapon).id];
  if (req.slot !== null) return arsenal[req.slot - 1] ?? current;
  const from = arsenal.indexOf(current ?? weaponOf(local.weapon).id);
  const n = arsenal.length;
  return arsenal[(((Math.max(0, from) + req.step) % n) + n) % n];
}
