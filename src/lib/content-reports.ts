export const CONTENT_KINDS = ["post", "product", "store"] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

export const REPORT_REASONS = {
  spam: "Spam",
  fraud: "Scam or misleading listing",
  abuse: "Harassment or hate",
  unsafe: "Unsafe or prohibited content",
  other: "Something else",
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;

export const REVIEW_ACTIONS = ["dismiss", "hide", "restore"] as const;
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];
export type ReportStatus = "open" | "dismissed" | "hidden" | "restored";

export const REPORT_TEXT_LIMIT = 500;
export const REPORT_PAGE_SIZE = 30;

export type ContentReport = {
  id: string;
  target_kind: ContentKind;
  target_id: string;
  subject: string;
  preview_url: string | null;
  context_path: string | null;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  created_at: string;
  reviewed_at: string | null;
  review_note: string | null;
  target_exists: boolean;
  hidden_by_report_id: string | null;
};

export type ContentReportPage = { reports: ContentReport[]; hasMore: boolean };
