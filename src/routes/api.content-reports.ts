import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/content-reports")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const { submitContentReport } = await import("@/lib/content-reports.server");
        return submitContentReport(request);
      },
    },
  },
});
