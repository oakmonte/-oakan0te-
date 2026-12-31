import { createFileRoute } from "@tanstack/react-router";

// The next burst of an import too long for one (import-runner.server.ts). Only
// the app calls this, with the same secret as the daily job.
export const Route = createFileRoute("/api/import/run")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const secret = process.env.CRON_SECRET;
        if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
          return new Response("Unauthorized", { status: 401 });
        }
        const body = (await request.json().catch(() => null)) as { jobId?: unknown } | null;
        if (typeof body?.jobId !== "string") {
          return Response.json({ error: "jobId required" }, { status: 400 });
        }
        const { supabaseAdmin } = await import("@/lib/integrations/my-supabase/client.server");
        const { data: job } = await supabaseAdmin
          .from("import_jobs")
          .select("id, store_id")
          .eq("id", body.jobId)
          .maybeSingle();
        if (!job) return Response.json({ error: "job not found" }, { status: 404 });

        const { startImport } = await import("@/lib/import-runner.server");
        startImport(request, job);
        return Response.json({ started: true }, { status: 202 });
      },
    },
  },
});
