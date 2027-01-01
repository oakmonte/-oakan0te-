/** What a shopper typed, as the words a product's name must all contain. */
export function searchWords(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
}

export function titleMatches(title: string, query: string): boolean {
  const name = title.toLowerCase();
  return searchWords(query).every((word) => name.includes(word));
}

/** A word as a database "contains" pattern. % and _ are its wildcards, and the
 *  API reads * as one too: typed by a shopper, each means only itself (for *,
 *  which can't be escaped, any one character). */
export function containsPattern(word: string): string {
  return `%${word.replace(/[\\%_]/g, "\\$&").replaceAll("*", "_")}%`;
}
