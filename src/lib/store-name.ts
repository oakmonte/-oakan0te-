// Store names can't hold apostrophes: the web address is made from the name,
// and "Chloe's" either loses the apostrophe silently or turns into a mangled
// address. Straight, curly and look-alike marks all count -- phones type
// curly ones.
const APOSTROPHES = /['‘’ʼ´`]/g;

export function hasApostrophe(name: string): boolean {
  APOSTROPHES.lastIndex = 0;
  return APOSTROPHES.test(name);
}

/** The name with every apostrophe removed ("Chloe's Closet" -> "Chloes Closet"). */
export function withoutApostrophes(name: string): string {
  return name.replace(APOSTROPHES, "");
}
