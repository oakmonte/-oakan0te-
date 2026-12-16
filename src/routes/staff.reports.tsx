import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import {
  Card,
  ErrorNote,
  PageHeader,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "@/components/staff/staff-ui";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  REPORT_REASONS,
  REPORT_TEXT_LIMIT,
  type ContentReport,
  type ContentReportPage,
  type ReportStatus,
  type ReviewAction,
} from "@/lib/content-reports";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { staffApi, when } from "@/lib/staff-api";

export const Route = createFileRoute("/staff/reports")({
  head: () => ({ meta: [{ title: "Reports — Oakmonte Staff" }] }),
  component: ReportsPage,
});

const API = "/api/staff/content-reports";
const tabs = ["open", "reviewed"] as const;
const stateLabel: Record<ReportStatus, string> = {
  open: "Open",
  dismissed: "Dismissed",
  hidden: "Hidden",
  restored: "Restored",
};
const actionLabel: Record<ReviewAction, string> = {
  dismiss: "Dismiss report",
  hide: "Hide item",
  restore: "Restore item",
};

function ReportsPage() {
  const [tab, setTab] = useState<(typeof tabs)[number]>("open");
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<ContentReportPage | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [decision, setDecision] = useState<{ report: ContentReport; action: ReviewAction } | null>(
    null,
  );
  const closeDecision = () => setDecision(null);
  useOverlayHistory(!!decision, closeDecision);

  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    staffApi<ContentReportPage>(API + "?status=" + tab + "&page=" + page)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Couldn't load reports.");
      });
    return () => {
      active = false;
    };
  }, [tab, page, revision]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Content reports"
        hint="Review reports about posts, products, and stores."
      />
      <div className="flex flex-wrap items-center gap-2">
        {tabs.map((value) => (
          <button
            key={value}
            type="button"
            className={value === tab ? buttonClass : secondaryButtonClass}
            aria-pressed={value === tab}
            onClick={() => {
              setTab(value);
              setPage(0);
              setNotice("");
            }}
          >
            {value === "open" ? "Open" : "Reviewed"}
          </button>
        ))}
        <button
          type="button"
          className={secondaryButtonClass + " ml-auto"}
          onClick={() => {
            setNotice("");
            setRevision((n) => n + 1);
          }}
        >
          Refresh
        </button>
      </div>

      {notice && (
        <p role="status" className="text-sm font-medium text-emerald-900">
          {notice}
        </p>
      )}
      <ErrorNote>{error}</ErrorNote>
      {!data && !error && (
        <p role="status" className="text-sm text-stone-600">
          Loading reports…
        </p>
      )}
      {data?.reports.length === 0 && (
        <Card>{tab === "open" ? "No open reports." : "No reviewed reports."}</Card>
      )}
      {data?.reports.map((report) => (
        <ReportCard
          key={report.id}
          report={report}
          onAction={(action) => setDecision({ report, action })}
        />
      ))}
      {data && (page > 0 || data.hasMore) && (
        <nav aria-label="Report pages" className="flex items-center justify-between gap-2">
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={page === 0}
            onClick={() => setPage((n) => n - 1)}
          >
            Previous
          </button>
          <span className="text-sm">Page {page + 1}</span>
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={!data.hasMore}
            onClick={() => setPage((n) => n + 1)}
          >
            Next
          </button>
        </nav>
      )}

      <Dialog
        open={!!decision}
        onOpenChange={(open) => {
          if (!open) closeDecision();
        }}
      >
        {decision && (
          <DecisionDialog
            report={decision.report}
            action={decision.action}
            onDone={() => {
              const notices = {
                dismiss: "Report dismissed.",
                hide: "Item hidden.",
                restore: "Item restored.",
              };
              setNotice(notices[decision.action]);
              closeDecision();
              setPage(0);
              setRevision((n) => n + 1);
            }}
          />
        )}
      </Dialog>
    </div>
  );
}

const evidenceLink =
  "inline-flex min-h-11 items-center text-sm font-medium text-emerald-900 underline underline-offset-4";

function ReportCard({
  report,
  onAction,
}: {
  report: ContentReport;
  onAction: (action: ReviewAction) => void;
}) {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-stone-600">
        <span className="capitalize">
          {report.target_kind} · {stateLabel[report.status]}
        </span>
        <time dateTime={report.created_at}>{when(report.created_at)}</time>
      </div>
      <h2 className="mt-1 break-words text-base font-semibold">{report.subject}</h2>
      <p className="mt-2 text-sm font-medium">{REPORT_REASONS[report.reason]}</p>
      {report.details && (
        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-stone-700">
          {report.details}
        </p>
      )}
      {!report.target_exists && (
        <p className="mt-2 text-sm text-stone-600">The reported item is no longer available.</p>
      )}
      {report.hidden_by_report_id && report.status !== "hidden" && (
        <p className="mt-2 text-sm text-stone-600">This item is already hidden.</p>
      )}
      {(report.context_path || report.preview_url) && (
        <div className="flex flex-wrap gap-x-4">
          {report.context_path && (
            <a className={evidenceLink} href={report.context_path} target="_blank" rel="noreferrer">
              Open page
            </a>
          )}
          {report.preview_url && (
            <a className={evidenceLink} href={report.preview_url} target="_blank" rel="noreferrer">
              Open reported media
            </a>
          )}
        </div>
      )}
      {report.reviewed_at && (
        <div className="mt-2 text-xs text-stone-600">
          <p>Reviewed {when(report.reviewed_at)}</p>
          {report.review_note && (
            <p className="mt-1 whitespace-pre-wrap break-words">{report.review_note}</p>
          )}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {report.status === "open" && (
          <>
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => onAction("dismiss")}
            >
              {actionLabel.dismiss}
            </button>
            {report.target_exists && !report.hidden_by_report_id && (
              <button type="button" className={buttonClass} onClick={() => onAction("hide")}>
                {actionLabel.hide}
              </button>
            )}
          </>
        )}
        {report.status === "hidden" && report.hidden_by_report_id === report.id && (
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => onAction("restore")}
          >
            {actionLabel.restore}
          </button>
        )}
      </div>
    </Card>
  );
}

function DecisionDialog({
  report,
  action,
  onDone,
}: {
  report: ContentReport;
  action: ReviewAction;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const description =
    action === "dismiss"
      ? "Close the report and leave the item as it is."
      : action === "restore"
        ? "Remove the moderation hold so the item can appear again."
        : report.target_kind === "store"
          ? "Hide this storefront and its product listings from the public."
          : "Hide the reported item from the public.";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await staffApi(API, { method: "PATCH", body: { id: report.id, action, note } });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the review.");
      setSaving(false);
    }
  }
  return (
    <DialogContent className="w-[calc(100%-2rem)] rounded-2xl bg-white text-stone-900">
      <DialogTitle>{actionLabel[action]}</DialogTitle>
      <DialogDescription>{description}</DialogDescription>
      <form onSubmit={submit} className="space-y-3">
        <label className="grid gap-1.5 text-sm font-medium">
          Staff note (optional)
          <textarea
            className={inputClass}
            rows={3}
            maxLength={REPORT_TEXT_LIMIT}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        <ErrorNote>{error}</ErrorNote>
        <button type="submit" className={buttonClass} disabled={saving}>
          {saving ? "Saving…" : actionLabel[action]}
        </button>
      </form>
    </DialogContent>
  );
}
