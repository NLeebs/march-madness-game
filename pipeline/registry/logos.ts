import { readdirSync } from "node:fs";

// Relative to the repo root, where npm runs scripts.
const LOGO_DIR = "public/team-logos";

/**
 * Where the site serves a school's logo. The path is right even without a file: next.config.js
 * then serves the basketball.
 */
export function logoPath(slug: string): string {
  return `/team-logos/${slug}.png`;
}

/**
 * The slugs that have a logo file. From a listing, because Windows finds a file whatever its
 * letter case and the deployed site doesn't.
 */
export function loadLogoSlugs(dir: string = LOGO_DIR): Set<string> {
  const files = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile());
  return new Set(files.filter(({ name }) => name.endsWith(".png")).map(({ name }) => name.slice(0, -".png".length)));
}
