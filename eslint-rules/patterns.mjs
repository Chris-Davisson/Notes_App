// Shared patterns for the tunable-literal rules (VISION §1, "Nothing visual or tunable is hardcoded").

/** A pixel length other than 0px or 1px, not part of a larger word or number. */
export const PX_PATTERN = /(?<![\w.-])(?!(?:0|1)px\b)\d*\.?\d+px\b/;

/** A hex color as a standalone value: #rgb, #rgba, #rrggbb, #rrggbbaa. */
export const HEX_PATTERN = /(?:^|[\s,(:])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})(?=$|[\s,;)!])/i;

/** A functional color. */
export const COLOR_FN_PATTERN = /\b(?:rgba?|hsla?)\(/i;

/** Timer-like calls and the argument index that holds their delay. */
export const TIMER_DELAY_ARG = new Map([
  ['setTimeout', 1],
  ['setInterval', 1],
  ['debounce', 1],
  ['throttle', 1],
]);
