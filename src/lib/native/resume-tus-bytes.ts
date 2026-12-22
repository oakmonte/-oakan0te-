/** Bunny's confirmed offset is authoritative, including after a PATCH whose
 * acknowledgement never made it to the phone. */
export async function resumeTusBytes(
  size: number,
  readOffset: () => Promise<number>,
  sendFrom: (offset: number) => Promise<void>,
) {
  const confirmed = async () => {
    const offset = await readOffset();
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > size) {
      throw new Error("Could not check video upload progress. Try again.");
    }
    return offset;
  };
  let offset = await confirmed();
  let stalled = 0;
  while (offset < size) {
    await sendFrom(offset);
    const next = await confirmed();
    if (next < offset) throw new Error("The video upload offset went backwards. Try again.");
    stalled = next > offset ? 0 : stalled + 1;
    if (stalled === 3) {
      throw new Error("Video upload paused. Retry to continue where it stopped.");
    }
    offset = next;
  }
}
