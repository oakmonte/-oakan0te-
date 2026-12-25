import { emailSubject, renderEmail, type EmailContent } from "@/lib/email";
import { CONTACT_EMAIL } from "@/components/legal/legal-facts";
import { ROOT_DOMAIN } from "@/lib/store-host";

// Sends Oakmonte's emails through Resend (resend.com). Server-only.
//
//   RESEND_API_KEY  the key, on Vercel. Without it nothing is sent and nothing
//                   else changes, like push without its credentials.
//   EMAIL_FROM      who it's from; the domain must be verified in Resend.
//
// Never throws: an email must not undo what it reports. Callers cap the wait
// (withTimeout in push.server.ts).

const FROM = `Oakmonte <orders@${ROOT_DOMAIN}>`;
/** The address links in an email open: the live site, or the test site when
 *  the test site sent it. A buyer's order link works on any of them. */
export function emailOrigin(): string {
  const branch = process.env.VERCEL_BRANCH_URL;
  return process.env.VERCEL_ENV === "preview" && branch
    ? `https://${branch}`
    : `https://${ROOT_DOMAIN}`;
}

export async function sendEmail(input: {
  to: string;
  /** Names this one email, so a repeat within a day isn't sent twice. */
  key: string;
  content: EmailContent;
}): Promise<boolean> {
  const secret = process.env.RESEND_API_KEY;
  if (!secret || !input.to) return false;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
        "Idempotency-Key": input.key.slice(0, 256),
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || FROM,
        to: [input.to],
        // The inbox a person reads.
        reply_to: CONTACT_EMAIL,
        subject: emailSubject(input.content.title),
        ...renderEmail(input.content),
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) return true;
    // Never the address: these lines stay in the logs.
    console.error(
      "email not sent",
      input.key,
      response.status,
      (await response.text()).slice(0, 200),
    );
  } catch (err) {
    console.error("email not sent", input.key, err);
  }
  return false;
}
