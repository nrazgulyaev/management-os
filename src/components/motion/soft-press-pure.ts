/** What a press may move. Text links only change colour. */
export const PRESSABLE = 'button, a[href], summary, [role="button"], [role="tab"], [role="switch"], [role="menuitem"]';

/** Cards that are dragged, and everything a page opts out of. */
export const NOT_PRESSABLE = '[data-no-press], [draggable="true"], [aria-roledescription], :disabled, [aria-disabled="true"]';

/**
 * How far a pressed element shrinks. The edges travel about the same distance
 * at any size: a round icon visibly gives way, a wide card barely moves.
 */
export function pressScale(width: number, height: number): number {
  const side = Math.max(width, height, 1);
  return Math.round(Math.max(0.93, 1 - 4 / side) * 1000) / 1000;
}
