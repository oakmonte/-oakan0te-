// Stops buyers and sellers swapping contact details in Messages, so a sale
// can't quietly move off Oakmonte (and out of its payment protection) once
// they've met here. Checked in the composer, so the sender sees why at once,
// and again on the server (api.chat.messages.ts), which is what enforces it.
//
// Direct chats only: notes to self and the support thread are left alone.
// It catches the usual disguises -- spaced or dashed digits, "zero eight
// zero", O for 0, "name (at) gmail dot com", wa.me links, "my IG is @..." --
// not every possible one. Photos and voice notes aren't read.

export type ContactKind = "phone" | "email" | "link" | "handle" | "app";

const WORD_DIGITS: Record<string, string> = {
  zero: "0",
  oh: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
};

/** Number words to digits, and an O/o or I/l sitting among digits to 0/1. */
function normalise(text: string): string {
  let t = text.toLowerCase();
  t = t.replace(
    /\b(zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/g,
    (w) => WORD_DIGITS[w],
  );
  // An o or l touching a digit (through separators) is almost always a
  // disguised 0 or 1: "o8o3", "080l".
  for (let i = 0; i < 3; i++) {
    t = t.replace(/(\d[\s.\-_/*]*)o|o(?=[\s.\-_/*]*\d)/g, (m) => m.replace("o", "0"));
    t = t.replace(/(\d[\s.\-_/*]*)[il]|[il](?=[\s.\-_/*]*\d{2})/g, (m) => m.replace(/[il]/, "1"));
  }
  return t;
}

// Digits with only spaces, dots, dashes, slashes, brackets, stars or
// underscores between them: 9+ of them (a phone or bank account number in
// most countries), or 8+ after a + (an international number, as short as
// Singapore's). Commas aren't separators, so prices ("₦1,250,000") never
// match, and a date (12/12/2026) is too short.
const SEP = String.raw`[\s.\-_/*()]{0,3}`;
const PHONE = new RegExp(String.raw`\+${SEP}\d(?:${SEP}\d){7,}|\d(?:${SEP}\d){8,}`);

const EMAIL =
  /[a-z0-9._%+-]+\s*(?:@|\(\s*at\s*\)|\[\s*at\s*\])\s*[a-z0-9-]+\s*(?:\.|\(\s*dot\s*\)|\[\s*dot\s*\]|\sdot\s)\s*[a-z]{2,}/;
const MAIL_HOST = /\b(?:gmail|yahoo|hotmail|outlook|icloud|protonmail|ymail)\b/;

const URL = /\b(?:https?:\/\/|www\.)\S+/g;
const DOMAIN =
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|ng|io|me|co|app|link|shop|store|xyz|info|biz|ly|gg|to|bio|ee|tv|cc|page|site|online)\b(?:\/\S*)?/g;
const OWN_DOMAIN = /(?:^|\.|\/\/)oakmonte\.(?:store|app)(?:\/|$)/;

const HANDLE = /(?:^|[\s(:])@[a-z0-9_.]{3,}/;
const APP =
  /\b(?:whats\s*app|whatsap+|watsap+|wassap|w\/a|telegram|snap\s*chat|signal\s+app)\b|\b(?:dm|text|call|message|reach|chat|find|follow)\s+me\s+(?:on|at|via)\b|\bmy\s+(?:number|line|digits|contact|email|mail|ig|insta|handle|snap|tiktok|whatsapp)\b/;

function hasForeignLink(t: string): boolean {
  const found = [...(t.match(URL) ?? []), ...(t.match(DOMAIN) ?? [])];
  return found.some((u) => !OWN_DOMAIN.test(u.replace(/^https?:\/\/|^www\./, "//")));
}

/** What kind of contact detail the text carries, or null if none. */
export function findContactDetails(text: string): ContactKind | null {
  if (!text.trim()) return null;
  const t = normalise(text);
  if (EMAIL.test(t) || MAIL_HOST.test(t)) return "email";
  if (PHONE.test(t)) return "phone";
  if (hasForeignLink(t)) return "link";
  if (HANDLE.test(t)) return "handle";
  if (APP.test(t)) return "app";
  return null;
}

export const CONTACT_BLOCKED_MESSAGE =
  "Phone numbers, emails, links and social handles can't be shared in Messages. Keep the chat and the payment on Oakmonte so your order stays protected.";
