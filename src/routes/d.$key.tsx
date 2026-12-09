import { createFileRoute, redirect } from "@tanstack/react-router";

// The rider page's old address. It moved to /rider/<key> (Diadem,
// 2026-12-09); links already in couriers' notes and sellers' messages still
// point here, so this only forwards them.
export const Route = createFileRoute("/d/$key")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/rider/$key", params: { key: params.key }, replace: true });
  },
});
