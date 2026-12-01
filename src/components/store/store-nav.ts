import { createContext, useContext, useEffect } from "react";

/** The seller dashboard's bottom nav shows on every /store page. A page with a
 *  bottom bar of its own (an order's Book courier bar, the Products and
 *  Collections select bar) hides it while that bar is up, so the two never
 *  stack. The layout counts the pages asking, so overlapping asks can't
 *  bring the nav back early. */
export const StoreNavHideContext = createContext<() => () => void>(() => () => {});

/** Pages that want the setup look (blue wash, wavy header) from the layout
 *  without a ?checklist=true in the URL -- the setup checklist on /store
 *  itself. Counted like the nav hiders. */
export const StoreSetupLookContext = createContext<() => () => void>(() => () => {});

/** Give the dashboard layout the setup look while `on` is true. */
export function useStoreSetupLook(on: boolean) {
  const register = useContext(StoreSetupLookContext);
  useEffect(() => (on ? register() : undefined), [on, register]);
}

/** Hide the store nav while `hide` is true. */
export function useHideStoreNav(hide: boolean) {
  const register = useContext(StoreNavHideContext);
  useEffect(() => (hide ? register() : undefined), [hide, register]);
}
