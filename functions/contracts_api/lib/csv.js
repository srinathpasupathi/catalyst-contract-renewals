'use strict';
// CSV that is safe to open in a spreadsheet.
//
// A spreadsheet runs a cell that starts with = + - or @ as a formula, so text like
// that gets an apostrophe in front. The same happens after a semicolon, a tab or a
// line break inside a text: a spreadsheet that is set to semicolons would split
// the text there and start a new cell. Quotes after that separator do not help,
// because the spreadsheet takes them as the quotes around the cell.
const safe = (text) => text.replace(/(^|[;\t\r\n])(["\s]*)(?=[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/g, "$1$2'");

const csvCell = (value) => `"${(typeof value === 'number' ? String(value) : safe(String(value))).replaceAll('"', '""')}"`;
const csvRow = (cells) => `${cells.map(csvCell).join(',')}\r\n`;

// Reads a CSV file with commas, semicolons or tabs. Returns [{ line, cells }], where line is the line in the file.
function parseCsv(input) {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const first = text.split('\n', 1)[0];
  const separator = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [];
  let [cells, cell, quoted, line, start] = [[], '', false, 1, 1];
  const endRow = () => {
    cells.push(cell.trim());
    if (cells.some(Boolean)) rows.push({ line: start, cells });
    [cells, cell, start] = [[], '', line + 1];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted && c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"' && (quoted || !cell.trim())) quoted = !quoted;
    else if (!quoted && c === separator) { cells.push(cell.trim()); cell = ''; } else if (!quoted && c === '\n') { endRow(); line++; } else {
      if (c === '\n') line++;
      cell += c;
    }
  }
  endRow();
  return { rows, unclosed: quoted };
}

module.exports = { csvCell, csvRow, parseCsv };
