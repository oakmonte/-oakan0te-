/** Splits CSV text into rows of cells: quoted cells, doubled quotes, commas and
 *  line breaks inside quotes, any line ending, Excel's leading BOM. */
export function readCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false; // inside "..."
  let wasQuoted = false; // this cell had quotes, so its inner spaces are meant

  const endCell = () => {
    row.push(wasQuoted ? cell : cell.trim());
    cell = "";
    wasQuoted = false;
  };
  const endRow = () => {
    endCell();
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
  };

  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && !wasQuoted && cell.trim() === "") {
      quoted = true;
      wasQuoted = true;
      cell = "";
    } else if (char === ",") endCell();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      endRow();
    } else if (!wasQuoted || char.trim() !== "") cell += char;
  }
  if (quoted) throw new Error('The file ends in the middle of a "quoted" cell. Export it again.');
  if (cell !== "" || wasQuoted || row.length > 0) endRow();
  return rows;
}
