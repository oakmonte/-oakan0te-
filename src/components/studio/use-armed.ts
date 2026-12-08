import { useEffect, useState } from "react";

/** A two-tap action: the first tap arms it, a second within `ms` does it, and
 *  it disarms itself if the second tap never comes. Undo exists, but a thumb
 *  that slipped onto Delete shouldn't need to know that. Its own file because a
 *  component module that also exports a hook trips react-refresh. */
export function useArmed(ms = 3000) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), ms);
    return () => window.clearTimeout(timer);
  }, [armed, ms]);
  return [armed, setArmed] as const;
}
