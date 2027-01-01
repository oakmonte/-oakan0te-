import { expect, test } from "bun:test";
import { containsPattern, searchWords, titleMatches } from "./product-search";

test("every word has to be in the name, in any order", () => {
  expect(titleMatches("DIOR SAUVAGE ELIXIR 100MLS", "sauvage dior")).toBe(true);
  expect(titleMatches("DIOR SAUVAGE ELIXIR 100MLS", "  Dior   elix ")).toBe(true);
  expect(titleMatches("DIOR SAUVAGE ELIXIR 100MLS", "dior rose")).toBe(false);
  expect(titleMatches("Anything", "")).toBe(true);
});

test("signs a shopper types are not wildcards", () => {
  expect(containsPattern("100%")).toBe("%100\\%%");
  expect(containsPattern("a_b")).toBe("%a\\_b%");
  expect(containsPattern("a\\b")).toBe("%a\\\\b%");
  expect(containsPattern("5*")).toBe("%5_%");
  expect(searchWords(" a  b ")).toEqual(["a", "b"]);
});
