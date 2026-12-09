import { createContext } from "react";

/** Closes the open studio panel and puts back everything it changed (the
 *  editor snapshots the project when a panel opens). Provided by
 *  StudioEditor; StudioSheet shows its X only when there is one. Its own file
 *  so controls.tsx keeps exporting only components (Fast Refresh). */
export const PanelCancelContext = createContext<(() => void) | null>(null);
