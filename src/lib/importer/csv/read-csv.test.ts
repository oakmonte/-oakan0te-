import { expect, test } from "bun:test";
import { readCsv } from "./read-csv.js";
import { parseCsv } from "./parse.js";

test("quotes, commas, line breaks, Excel's BOM and blank lines", () => {
  expect(readCsv('\uFEFFa, b ,c\r\n"x, y","say ""hi""","two\nlines"\r\n\r\n1,,\n')).toEqual([
    ["a", "b", "c"],
    ["x, y", 'say "hi"', "two\nlines"],
    ["1", "", ""],
  ]);
  expect(readCsv('5" nail,ok')).toEqual([['5" nail', "ok"]]);
  expect(readCsv('a,"b"')).toEqual([["a", "b"]]);
  expect(() => readCsv('a,"b\nc,d')).toThrow("middle of");
});

test("rows by column name, short and long rows allowed", () => {
  expect(parseCsv("Name,Weight (kg)\nBag\nHat,2,extra").rows).toEqual([
    { name: "Bag" },
    { name: "Hat", "weight kg": "2" },
  ]);
});
