import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { privateJson, requireCaller, type Caller } from "@/lib/chat/chat.server";
import { readJson, requireStaff, staffError, staffJson, UUID_RE } from "@/lib/staff.server";
import {
  CONTENT_KINDS,
  REPORT_PAGE_SIZE,
  REPORT_REASONS,
  REPORT_TEXT_LIMIT,
  REVIEW_ACTIONS,
  type ContentKind,
  type ContentReport,
  type ContentReportPage,
  type ReportReason,
  type ReviewAction,
} from "@/lib/content-reports";

// The generated Supabase types can include these RPCs after the migration is applied.
type ModerationDatabase = {
  public: {
    Tables: Record<never, never>;
    Views: Record<never, never>;
    Functions: {
      submit_content_report: {
        Args: {
          p_reporter: string;
          p_kind: ContentKind;
          p_target: string;
          p_subject: string;
          p_preview: string | null;
          p_path: string | null;
          p_reason: ReportReason;
          p_details: string;
        };
        Returns: undefined;
      };
      list_content_reports: {
        Args: { p_reviewed: boolean; p_offset: number };
        Returns: ContentReport[];
      };
      review_content_report: {
        Args: { p_report: string; p_staff: string; p_action: ReviewAction; p_note: string };
        Returns: undefined;
      };
    };
  };
};
const moderationDb = supabaseAdmin as unknown as SupabaseClient<ModerationDatabase>;

type ReportTarget = { subject: string; preview: string | null; path: string | null };

function safePreview(url: string | null): string | null {
  if (!url || url.length > 2048) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password ? url : null;
  } catch {
    return null;
  }
}

async function readTarget(
  { db, me }: Caller,
  kind: ContentKind,
  id: string,
): Promise<ReportTarget | null> {
  // Always read through the caller's RLS. A guessed id cannot report a draft,
  // private post, hidden item, or a store the reporter is unable to open.
  if (kind === "post") {
    const { data, error } = await db
      .from("posts")
      .select("user_id, caption, media_url")
      .eq("id", id)
      .eq("status", "published")
      .maybeSingle();
    if (error) throw error;
    if (!data || data.user_id === me) return null;
    const { data: owner, error: ownerError } = await db
      .from("profiles")
      .select("personal_username")
      .eq("id", data.user_id)
      .maybeSingle();
    if (ownerError) throw ownerError;
    return {
      subject: data.caption?.trim() || "Post",
      preview: safePreview(data.media_url),
      path: owner?.personal_username
        ? "/profile/" + encodeURIComponent(owner.personal_username)
        : null,
    };
  }

  if (kind === "store") {
    const { data, error } = await db
      .from("stores")
      .select("owner_id, brand_name, logo_url, store_username")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    if (!data || data.owner_id === me) return null;
    return {
      subject: data.brand_name?.trim() || "Store",
      preview: safePreview(data.logo_url),
      path: data.store_username ? "/shop/" + encodeURIComponent(data.store_username) : null,
    };
  }

  const { data, error } = await db
    .from("products")
    .select("title, stores!inner(owner_id, store_username), product_variants(main_image_url)")
    .eq("id", id)
    .eq("status", "active")
    .limit(1, { referencedTable: "product_variants" })
    .maybeSingle();
  if (error) throw error;
  if (!data?.stores || data.stores.owner_id === me) return null;
  return {
    subject: data.title?.trim() || "Product",
    preview: safePreview(data.product_variants[0]?.main_image_url ?? null),
    path: data.stores.store_username
      ? "/shop/" + encodeURIComponent(data.stores.store_username)
      : null,
  };
}

function parseText(value: unknown): string | null {
  if (value == null) return "";
  if (typeof value !== "string" || value.length > REPORT_TEXT_LIMIT || value.includes("\0"))
    return null;
  return value.trim();
}

export async function submitContentReport(request: Request) {
  const caller = await requireCaller(request);
  if (!caller.ok) return caller.response;

  const body = await readJson(request);
  const kind = body?.kind;
  const id = body?.id;
  const reason = body?.reason;
  const details = parseText(body?.details);
  if (
    typeof kind !== "string" ||
    !CONTENT_KINDS.some((value) => value === kind) ||
    typeof id !== "string" ||
    !UUID_RE.test(id) ||
    typeof reason !== "string" ||
    !Object.hasOwn(REPORT_REASONS, reason) ||
    details === null
  ) {
    return privateJson(
      { error: "Choose a reason and check your report details." },
      { status: 400 },
    );
  }

  try {
    const target = await readTarget(caller.value, kind as ContentKind, id);
    if (!target) return privateJson({ error: "This item can't be reported." }, { status: 404 });
    const { error } = await moderationDb.rpc("submit_content_report", {
      p_reporter: caller.value.me,
      p_kind: kind as ContentKind,
      p_target: id,
      p_subject: Array.from(target.subject).slice(0, 240).join(""),
      p_preview: target.preview,
      p_path: target.path,
      p_reason: reason as ReportReason,
      p_details: details,
    });
    if (error?.code === "PT429") return privateJson({ error: error.message }, { status: 429 });
    if (error) throw error;
    return privateJson({ ok: true }, { status: 201 });
  } catch (err) {
    console.error("content report submission failed", err);
    return privateJson({ error: "Couldn't send your report. Try again." }, { status: 500 });
  }
}

export async function listContentReports(request: Request) {
  const auth = await requireStaff(request);
  if (!auth.ok) return auth.response;
  const search = new URL(request.url).searchParams;
  const page = Number(search.get("page") ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 10_000)
    return staffError("Invalid page.", 400);
  const { data, error } = await moderationDb.rpc("list_content_reports", {
    p_reviewed: search.get("status") === "reviewed",
    p_offset: page * REPORT_PAGE_SIZE,
  });
  if (error) {
    console.error("staff content report queue failed", error);
    return staffError("Couldn't load reports.", 500);
  }
  const response: ContentReportPage = {
    reports: data.slice(0, REPORT_PAGE_SIZE),
    hasMore: data.length > REPORT_PAGE_SIZE,
  };
  return staffJson(response);
}

export async function reviewContentReport(request: Request) {
  const auth = await requireStaff(request);
  if (!auth.ok) return auth.response;

  const body = await readJson(request);
  const id = body?.id;
  const action = body?.action;
  const note = parseText(body?.note);
  if (
    typeof id !== "string" ||
    !UUID_RE.test(id) ||
    typeof action !== "string" ||
    !REVIEW_ACTIONS.some((value) => value === action) ||
    note === null
  ) {
    return staffError("Check the review action and staff note.", 400);
  }

  const { error } = await moderationDb.rpc("review_content_report", {
    p_report: id,
    p_staff: auth.staff.id,
    p_action: action as ReviewAction,
    p_note: note,
  });
  if (error?.code === "PT404") return staffError(error.message, 404);
  if (error?.code === "PT409") return staffError(error.message, 409);
  if (error) {
    console.error("staff content report action failed", id, action, error);
    return staffError("Couldn't save the review. Try again.", 500);
  }
  return staffJson({ ok: true });
}
