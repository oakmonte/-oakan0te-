import { useState } from "react";
import { signOutBuyer, useBuyerAccount } from "@/lib/buyer-session";
import { BuyerSignInSheet } from "./BuyerSignInSheet";

/** The store shopper's account, top right of the storefront's Messages: "Sign
 *  in" for a guest, their email's initial once signed in (tap to sign out).
 *  Buyer sign-in only -- never the Oakmonte seller sign-in. */
export function BuyerAccountButton() {
  const email = useBuyerAccount();
  const [open, setOpen] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);

  if (!email) {
    return (
      <>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="h-9 shrink-0 rounded-full bg-chat-soft px-4 text-[14px] font-semibold text-chat-text active:scale-[0.97]"
        >
          Sign in
        </button>
        {open && <BuyerSignInSheet onClose={() => setOpen(false)} />}
      </>
    );
  }

  return (
    <div className="relative flex shrink-0 items-center gap-2">
      {confirmOut ? (
        <>
          <button
            type="button"
            onClick={() => setConfirmOut(false)}
            className="h-9 rounded-full px-3 text-[14px] font-semibold text-chat-muted"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() =>
              void signOutBuyer().then(() => {
                // A fresh anonymous buyer for this store.
                window.location.reload();
              })
            }
            className="h-9 rounded-full bg-chat-soft px-4 text-[14px] font-semibold text-chat-text"
          >
            Sign out
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => setConfirmOut(true)}
          aria-label={`Signed in as ${email}`}
          title={email}
          className="flex h-9 max-w-[180px] items-center gap-2 rounded-full bg-chat-soft pl-1 pr-3 text-[13.5px] font-semibold text-chat-text"
        >
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#2151f5] text-[13px] font-bold uppercase text-white">
            {email[0]}
          </span>
          <span className="truncate">{email}</span>
        </button>
      )}
    </div>
  );
}
