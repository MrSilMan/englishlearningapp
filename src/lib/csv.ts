/** Excel in Portuguese expects ";", because "," is the decimal mark. */
const SEPARATOR = ";";
/** Tells Excel that the text is UTF-8. Without it, accents are wrong. */
const BOM = "\uFEFF";

function cell(value: string): string {
  // Students type their own names. Spreadsheets run text that starts like this as a formula,
  // so an apostrophe marks it as plain text.
  const text = /^[=+\-@＝＋－＠\t\r\n]/.test(value) ? `'${value}` : value;
  return /[";\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(rows: string[][]): string {
  return BOM + rows.map((row) => `${row.map(cell).join(SEPARATOR)}\r\n`).join("");
}
