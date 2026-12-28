/** `#rgb` -> `#rrggbb`, keeping each digit's case. Anything else (6-digit, null) is returned as is. */
export function expandHexColour(colour: string | null): string | null {
  if (colour === null || !/^#[0-9a-fA-F]{3}$/.test(colour)) return colour;
  const [r, g, b] = colour.slice(1);
  return `#${r}${r}${g}${g}${b}${b}`;
}

/** A CBBD colour (bare hex digits) as `#rrggbb` in lower case; null if it isn't 3 or 6 hex digits. */
export function toCbbdHex(raw: string | null): string | null {
  if (raw === null || !/^([0-9a-fA-F]{3}){1,2}$/.test(raw)) return null;
  return expandHexColour(`#${raw.toLowerCase()}`);
}

/** Whether every channel of a `#rrggbb` colour is above 230. */
export function isNearWhite(hex: string): boolean {
  return [1, 3, 5].every((start) => parseInt(hex.slice(start, start + 2), 16) > 230);
}

/**
 * A team's colours from raw CBBD values. A near-white primary trades places with a secondary
 * that is present and not near-white; a missing primary stays missing.
 */
export function pickTeamColours(
  primary: string | null,
  secondary: string | null,
): { primary: string | null; secondary: string | null; swapped: boolean } {
  const first = toCbbdHex(primary);
  const second = toCbbdHex(secondary);
  if (first !== null && second !== null && isNearWhite(first) && !isNearWhite(second)) {
    return { primary: second, secondary: first, swapped: true };
  }
  return { primary: first, secondary: second, swapped: false };
}
