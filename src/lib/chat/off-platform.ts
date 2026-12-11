// Spots messages that try to move a sale off Oakmonte without carrying a
// contact detail -- the "cunning texts" contact-filter.ts can't refuse,
// because there is no number or handle in them to refuse:
//
//   pay_outside   "pay me directly", "send it to my Opay", "drop your account
//                 number", "cheaper if you pay outside the app"
//   contact_ask   "send me your number" -- asking for the other side's contact
//   move_off      "check my bio", "let's continue this elsewhere"
//
// These are FLAGGED, not refused: plenty of them are innocent, and a refusal
// on a guess would cost real sales. Flags are counted per store for staff
// (api.chat.messages.ts -> message_flags -> /staff/signals); nobody has to read
// a conversation to see where buyers are being pulled away.
//
// Pure and dependency-free, so the browser runs the same check to show the
// buyer a "payments outside Oakmonte aren't protected" note
// (OFF_PLATFORM_WARNING in features.ts) without asking the server.
//
// Deliberately narrow. Paying by bank transfer is a normal Paystack checkout
// option, so "transfer" alone, "I paid by transfer" or a bank's name alone is
// never flagged: only transfer TO the other person, or into a named account.

export type NudgeKind = "pay_outside" | "contact_ask" | "move_off";

const BANKS =
  "opay|palm\\s?pay|moniepoint|kuda|gtb|gt\\s?bank|guaranty|access(?:\\s?bank)?|zenith|first\\s?bank|uba|wema|alat|fcmb|sterling|fidelity|union\\s?bank|stanbic|polaris|providus|ecobank|keystone|carbon|vfd|paga";
const ACCOUNT = `(?:account|acct|acc|a\\/c|bank|${BANKS})`;
const MONEY = "(?:it|am|d|the|dat|that|money|cash|payment|balance|funds?|\\s)*";

const PAY_OUTSIDE: RegExp[] = [
  // pay me directly / pay me direct / pay directly to me
  /\bpay\s+(?:me\s+)?direct(?:ly)?\b/,
  /\bpay(?:ment)?\s+(?:to\s+)?me\s+direct(?:ly)?\b/,
  // send / transfer / pay / drop (it / the money / am) to|into my account|opay|...
  new RegExp(
    `\\b(?:send|transfer|pay|drop|move|credit)\\s+${MONEY}(?:to|into|in|for|via|through)\\s+(?:my|our|this|dis)\\s+${ACCOUNT}\\b`,
  ),
  // ... into / via opay (no "my")
  new RegExp(`\\b(?:send|transfer|pay)\\s+${MONEY}(?:to|into|via|through)\\s+(?:${BANKS})\\b`),
  // transfer (it) (directly) to me
  /\btransfer\s+(?:it\s+|am\s+|the\s+money\s+)?(?:direct(?:ly)?\s+)?to\s+me\b/,
  // account number / my account details / acct no / give me your account
  /\b(?:account|acct|acc|a\/c)\s*(?:number|num|no\.?|details?|name)\b/,
  new RegExp(`\\bmy\\s+(?:${BANKS})\\s+(?:number|no|details?|account)\\b`),
  // outside / off / bypass / avoid / skip the app|site|platform|checkout|oakmonte
  /\b(?:outside|off|bypass(?:ing)?|avoid(?:ing)?|skip(?:ping)?)\s+(?:of\s+)?(?:the\s+|this\s+|dis\s+)?(?:oakmonte|app|site|website|platform|checkout|paystack)\b/,
  // avoid / save / skip / no (the) fees | charges | commission
  /\b(?:avoid|save|skip|dodge|escape|no|without)\s+(?:the\s+|their\s+|dem\s+|any\s+)?(?:platform\s+|app\s+|site\s+|oakmonte\s+)?(?:fees?|charges?|commission|cuts?)\b/,
  // cheaper / discount ... if you pay|transfer direct|outside
  /\b(?:cheaper|discount|less|reduce|remove)\b[^.?!\n]{0,40}\b(?:direct(?:ly)?|outside|transfer\s+to\s+me)\b/,
];

const CONTACT_ASK: RegExp[] = [
  // send me your number / what's your number / drop your digits / wetin be your number
  /\b(?:send|drop|give|share|text|forward|wetin\s+be|what\s+is|what'?s|whats|whts)\s+(?:me\s+)?(?:your|ur|yr|ya)\s+(?:phone\s+)?(?:number|digits|line|contact|cell|mobile|email|mail|ig|insta(?:gram)?|snap|telegram|handle|socials?)\b/,
  /\b(?:your|ur|yr)\s+(?:phone\s+)?(?:number|digits|line|contact)\s+(?:abeg|please|pls|plz)\b/,
];

const MOVE_OFF: RegExp[] = [
  // check my bio / link in bio / number is in my bio|profile|page
  /\b(?:check|see|look\s+at|visit|go\s+to)\s+(?:my|our)\s+(?:bio|profile|page|status)\b/,
  /\b(?:link|number|contact|details)\s+(?:is\s+|dey\s+)?(?:in|on)\s+(?:my|our|the)\s+(?:bio|profile|status)\b/,
  // let's continue / talk this elsewhere | offline | privately | somewhere else
  /\b(?:talk|chat|continue|discuss|speak|reach|sort|settle|finish)\s+(?:about\s+)?(?:this\s+|it\s+|am\s+)?(?:elsewhere|offline|privately|in\s+private|somewhere\s+else|outside)\b/,
];

/** Lower-case, curly quotes straightened, runs of whitespace collapsed. */
function normalise(text: string): string {
  return text.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ");
}

/** The kind of off-platform nudge the text carries, or null. */
export function findOffPlatformNudge(text: string | null | undefined): NudgeKind | null {
  if (!text || !text.trim()) return null;
  const t = normalise(text);
  if (PAY_OUTSIDE.some((re) => re.test(t))) return "pay_outside";
  if (CONTACT_ASK.some((re) => re.test(t))) return "contact_ask";
  if (MOVE_OFF.some((re) => re.test(t))) return "move_off";
  return null;
}

/** The note a buyer sees under a seller's message that matched. */
export const OFF_PLATFORM_NOTE =
  "Payments made outside Oakmonte aren't protected. Pay at checkout so your order is covered.";
