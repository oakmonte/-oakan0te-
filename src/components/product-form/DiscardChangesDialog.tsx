import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/** Asked when a seller taps Cancel on a product with unsaved edits. Cancel is
 *  not Save (product-form/CLAUDE.md): Discard drops the edits and the
 *  autosaved copy, so they don't come back next time as "restored". The
 *  collection page asks the same way, with its own description. */
export function DiscardChangesDialog({
  open,
  description = "Your edits to this product won't be saved.",
  onKeepEditing,
  onDiscard,
}: {
  open: boolean;
  description?: string;
  onKeepEditing: () => void;
  onDiscard: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onKeepEditing()}>
      <AlertDialogContent className="max-w-[92vw] rounded-2xl">
        <AlertDialogHeader>
          <AlertDialogTitle>Discard changes?</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="rounded-full">Keep editing</AlertDialogCancel>
          <AlertDialogAction onClick={onDiscard} className="rounded-full bg-black">
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
