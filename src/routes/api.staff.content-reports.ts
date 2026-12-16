import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/staff/content-reports")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const { listContentReports } = await import("@/lib/content-reports.server");
        return listContentReports(request);
      },
      PATCH: async ({ request }: { request: Request }) => {
        const { reviewContentReport } = await import("@/lib/content-reports.server");
        return reviewContentReport(request);
      },
    },
  },
});
