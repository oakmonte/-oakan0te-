import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { isOffline, supabase } from "@/lib/integrations/my-supabase/client";

export function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    const read = () =>
      supabase.auth.getSession().then(({ data }) => {
        if (!mounted) return;
        setSession(data.session);
        setLoading(false);
      });
    void read();
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      // Offline, auth-js reports "no session" once its token refresh gives up;
      // the seller is still signed in (see keepSessionOffline in client.ts).
      if (!s && event === "INITIAL_SESSION" && isOffline()) return;
      setSession(s);
      setLoading(false);
    });
    // Back online: the real session again (auth-js refreshes it now).
    const online = () => void read();
    window.addEventListener("online", online);
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
      window.removeEventListener("online", online);
    };
  }, []);

  return { session, user: session?.user ?? null, loading };
}
