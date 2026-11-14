export const STORE_SITE_THEMES = [
  "PADRAO",
  "COPA",
  "NAMORADOS",
  "SAO_JOAO",
  "BLACK",
] as const;

export type StoreSiteTheme = (typeof STORE_SITE_THEMES)[number];

export function normalizeStoreSiteTheme(value: unknown): StoreSiteTheme {
  return STORE_SITE_THEMES.find((theme) => theme === value) ?? "PADRAO";
}
