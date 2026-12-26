import { expect, test } from "bun:test";
import { sharedRead } from "./shared-read";

function server() {
  const answers: ((v: string) => void)[] = [];
  return { answers, ask: () => new Promise<string>((resolve) => answers.push(resolve)) };
}

test("everyone asking at once shares one request", async () => {
  const { answers, ask } = server();
  const reads = sharedRead<string>();
  const all = Array.from({ length: 15 }, () => reads.read("me", ask));
  expect(answers).toHaveLength(1);
  answers[0]("stores");
  expect(await Promise.all(all)).toEqual(Array(15).fill("stores"));
});

test("asks again once answered, and after a failure", async () => {
  const { answers, ask } = server();
  const reads = sharedRead<string>();
  const first = reads.read("me", ask);
  answers[0]("a");
  await first;
  void reads.read("me", ask);
  expect(answers).toHaveLength(2);

  const failing = sharedRead<string>();
  await expect(failing.read("me", () => Promise.reject(new Error("offline")))).rejects.toThrow();
  expect(await failing.read("me", async () => "back")).toBe("back");
});

test("a store created meanwhile: nobody gets the answer from before it", async () => {
  const { answers, ask } = server();
  const reads = sharedRead<string>();
  const before = reads.read("me", ask);
  reads.forget();
  const after = reads.read("me", ask);
  expect(answers).toHaveLength(2);
  // The old answer arriving late neither ends nor replaces the new request.
  answers[0]("one store");
  expect(await before).toBe("one store");
  expect(reads.read("me", ask)).toBe(after);
  answers[1]("two stores");
  expect(await after).toBe("two stores");
});

test("another account or another picked store is another question", () => {
  const { answers, ask } = server();
  const reads = sharedRead<string>();
  void reads.read("me|a", ask);
  void reads.read("me|b", ask);
  void reads.read("you|b", ask);
  expect(answers).toHaveLength(3);
});
