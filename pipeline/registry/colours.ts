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

interface ColourPair {
  primary: string | null;
  secondary: string | null;
}

/**
 * A team's colours from raw CBBD values, with a stored colour wherever CBBD has none. A near-white
 * primary trades places with a secondary that is present and not near-white.
 */
export function pickTeamColours(
  primary: string | null,
  secondary: string | null,
  stored: ColourPair = { primary: null, secondary: null },
): ColourPair & { swapped: boolean } {
  const cbbd = { primary: toCbbdHex(primary), secondary: toCbbdHex(secondary) };
  if (cbbd.primary === null && cbbd.secondary === null) return { ...stored, swapped: false };

  const known = inCbbdOrder(stored, cbbd);
  const first = cbbd.primary ?? known.primary;
  const second = cbbd.secondary ?? known.secondary;
  if (isKnownNearWhite(first) && second !== null && !isKnownNearWhite(second)) {
    return { primary: second, secondary: first, swapped: true };
  }
  return { primary: first, secondary: second, swapped: false };
}

/** The stored pair as CBBD orders it: turned back if an earlier sync swapped it. */
function inCbbdOrder(stored: ColourPair, cbbd: ColourPair): ColourPair {
  const looksSwapped =
    isKnownNearWhite(stored.secondary) && stored.primary !== null && !isKnownNearWhite(stored.primary);
  const cbbdAgrees =
    isKnownNearWhite(cbbd.primary) ||
    (cbbd.secondary !== null && cbbd.secondary === normaliseColour(stored.primary));
  return looksSwapped && cbbdAgrees ? { primary: stored.secondary, secondary: stored.primary } : stored;
}

/** A stored colour as `#rrggbb` in lower case, to compare it with CBBD's. */
export function normaliseColour(colour: string | null): string | null {
  return expandHexColour(colour)?.toLowerCase() ?? null;
}

function isKnownNearWhite(colour: string | null): boolean {
  const hex = expandHexColour(colour);
  return hex !== null && isNearWhite(hex);
}
