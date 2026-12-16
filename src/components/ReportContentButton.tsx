import * as Dialog from "@radix-ui/react-dialog";
import { Flag, X } from "lucide-react";
import { useState, type CSSProperties, type FormEvent } from "react";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { authedFetch } from "@/lib/authed-fetch";
import { buyerAuthClient, storefrontAuthClient, useStorefrontChat } from "@/lib/buyer-session";
import { REPORT_REASONS, REPORT_TEXT_LIMIT, type ContentKind } from "@/lib/content-reports";

export function ReportContentButton({
  kind,
  targetId,
  className,
  style,
  iconOnly = false,
}: {
  kind: ContentKind;
  targetId: string;
  className: string;
  style?: CSSProperties;
  iconOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const title = "Report " + kind;
  useOverlayHistory(open, () => setOpen(false));

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          className={className}
          style={style}
          aria-label={title}
          title={iconOnly ? title : undefined}
        >
          <Flag size={iconOnly ? 21 : 17} aria-hidden="true" className="shrink-0" />
          {!iconOnly && title}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[150] bg-black/55" />
        <Dialog.Content className="fixed inset-x-4 top-1/2 z-[151] mx-auto max-h-[85dvh] max-w-md -translate-y-1/2 overflow-y-auto rounded-2xl bg-chat-bg p-5 text-chat-text shadow-xl">
          <Dialog.Title className="pr-10 text-lg font-semibold">{title}</Dialog.Title>
          <Dialog.Close
            className="absolute right-3 top-3 grid size-10 place-items-center rounded-full hover:bg-chat-soft"
            aria-label="Close report"
          >
            <X size={20} aria-hidden="true" />
          </Dialog.Close>
          <Dialog.Description className="mt-1 text-sm text-chat-muted">
            Oakmonte’s moderation team will review your report.
          </Dialog.Description>
          <ReportForm kind={kind} targetId={targetId} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ReportForm({ kind, targetId }: { kind: ContentKind; targetId: string }) {
  const chat = useStorefrontChat();
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reason || state !== "idle") return;
    setError("");
    setState("sending");

    try {
      let client = storefrontAuthClient(chat);
      const { data } = await client.auth.getSession();
      if (!data.session) {
        // Sign in on the existing buyer client so reporting as a guest never
        // changes the seller session or signs anyone into seller onboarding.
        client = buyerAuthClient();
        const { data: buyer } = await client.auth.getSession();
        if (!buyer.session) {
          const { data: guest, error: guestError } = await client.auth.signInAnonymously();
          if (guestError || !guest.session)
            throw new Error("Couldn't start a guest session. Try again.");
        }
      }

      const response = await authedFetch(
        "/api/content-reports",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind, id: targetId, reason, details }),
        },
        client,
      );
      const result = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? "Couldn't send your report. Try again.");
      setState("sent");
    } catch (err) {
      setState("idle");
      setError(err instanceof Error ? err.message : "Couldn't send your report. Try again.");
    }
  }

  if (state === "sent") {
    return (
      <div className="mt-5 space-y-4">
        <p role="status" className="text-sm font-medium">
          Report sent. Thank you for flagging it.
        </p>
        <Dialog.Close className="min-h-11 w-full rounded-xl bg-chat-text px-4 font-semibold text-chat-bg">
          Done
        </Dialog.Close>
      </div>
    );
  }

  const fieldClass =
    "min-h-11 w-full rounded-xl border border-chat-border bg-chat-bg px-3 py-2 text-base text-chat-text";
  return (
    <form onSubmit={submit} className="mt-4 space-y-4">
      <label className="grid gap-1.5 text-sm font-medium">
        Reason
        <select
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          required
          className={fieldClass}
        >
          <option value="">Choose a reason</option>
          {Object.entries(REPORT_REASONS).map(([value, label]) => (
            <option value={value} key={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1.5 text-sm font-medium">
        Details (optional)
        <textarea
          value={details}
          onChange={(event) => setDetails(event.target.value)}
          maxLength={REPORT_TEXT_LIMIT}
          rows={3}
          className={fieldClass}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={!reason || state === "sending" || chat?.ready === false}
        className="min-h-11 w-full rounded-xl bg-chat-text px-4 font-semibold text-chat-bg disabled:opacity-50"
      >
        {state === "sending" ? "Sending…" : "Send report"}
      </button>
    </form>
  );
}
