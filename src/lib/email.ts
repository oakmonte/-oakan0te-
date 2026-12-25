// What Oakmonte's emails look like. One plain layout: a heading, a few
// paragraphs, an optional list with amounts, one button. Tables and inline
// styles because that is what Gmail and Outlook agree on. Pure, so the words
// can be tested without sending anything; sending is email.server.ts.

export type EmailContent = {
  title: string;
  paragraphs: string[];
  /** Order lines: what on the left, how much on the right. */
  rows?: { label: string; value: string; strong?: boolean }[];
  button?: { label: string; url: string };
  /** Small print under the button. */
  footer?: string;
};

/** Store names, product titles and buyers' names are typed by strangers. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** One line, no control characters, and short enough for a phone's list. */
export function emailSubject(text: string): string {
  // eslint-disable-next-line no-control-regex
  const line = text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

export function renderEmail(content: EmailContent): { html: string; text: string } {
  const { title, paragraphs, rows = [], button, footer } = content;
  const e = escapeHtml;
  const lines = rows
    .map(({ label, value, strong }) => {
      const cell = `padding:8px 0;border-top:1px solid #ececec;font-size:15px;line-height:22px;${strong ? "font-weight:600;" : ""}`;
      return `<tr><td style="${cell}">${e(label)}</td><td align="right" style="${cell}white-space:nowrap;padding-left:16px">${e(value)}</td></tr>`;
    })
    .join("");
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title></head>
<body style="margin:0;padding:0;background:#f5f5f3">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f3"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:20px;color:#111111;${FONT}"><tr><td style="padding:32px 24px">
<p style="margin:0 0 24px;font-size:15px;font-weight:700">Oakmonte</p>
<h1 style="margin:0 0 12px;font-size:22px;line-height:28px;font-weight:600">${e(title)}</h1>
${paragraphs.map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:#444444">${e(p)}</p>`).join("\n")}
${lines ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 16px;${FONT}">${lines}</table>` : ""}
${button ? `<p style="margin:24px 0 0"><a href="${e(button.url)}" style="display:inline-block;background:#111111;color:#ffffff;text-decoration:none;font-size:16px;font-weight:600;padding:14px 28px;border-radius:999px">${e(button.label)}</a></p>` : ""}
${footer ? `<p style="margin:24px 0 0;font-size:13px;line-height:20px;color:#777777">${e(footer)}</p>` : ""}
</td></tr></table>
</td></tr></table>
</body>
</html>`;
  const text = [
    title,
    ...paragraphs,
    rows.map(({ label, value }) => `${label}: ${value}`).join("\n"),
    button ? `${button.label}: ${button.url}` : "",
    footer ?? "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { html, text };
}
