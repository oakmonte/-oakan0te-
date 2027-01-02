import { specForTheme } from "./theme-specs";
import { THEMES, type ThemeId } from "./types";

/** The colour a theme's page sits on ("motion" for a store that never picked). */
export function groundOfTheme(slug: string | null): string {
  const id = (slug ?? "motion") as ThemeId;
  return THEMES.find((t) => t.id === id)?.background ?? specForTheme(id).bg;
}
