import { expect, test } from "bun:test";
import { emailSubject, renderEmail } from "./email";

test("what strangers typed can't become markup or a second header", () => {
  const { html, text } = renderEmail({
    title: 'Order from <img src=x onerror="a">',
    paragraphs: ["Tom & Co's"],
    rows: [{ label: "<b>Tee</b>", value: "₦5,000" }],
    button: { label: "Open", url: "https://oakmonte.store/order/1?t=a&b=c" },
  });
  expect(html).not.toContain("<img");
  expect(html).not.toContain("<b>Tee");
  expect(html).toContain("Tom &amp; Co&#39;s");
  expect(html).toContain('href="https://oakmonte.store/order/1?t=a&amp;b=c"');
  expect(text).toContain("Open: https://oakmonte.store/order/1?t=a&b=c");
  expect(text).toContain("<b>Tee</b>: ₦5,000");
  expect(emailSubject("New order\r\nBcc: someone@example.com")).toBe(
    "New order Bcc: someone@example.com",
  );
  expect(emailSubject("a".repeat(300))).toHaveLength(120);
});
