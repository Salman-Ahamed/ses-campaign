import fs from 'node:fs';

export type Person = { email: string; [column: string]: string };

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  const endField = () => {
    row.push(field.trim());
    field = '';
  };
  const endRow = () => {
    endField();
    if (row.some(Boolean)) rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i + 1] === '"') field += text[++i]; // "" is an escaped quote
      else quoted = false;
    } else if (char === '"' && field.trim() === '') quoted = true;
    else if (char === ',') endField();
    else if (char === '\n') endRow();
    else field += char;
  }
  if (quoted) throw new Error('Broken CSV: a quote (") is never closed');
  endRow();
  return rows;
}

// Returns one object per person, such as { email, name }, without duplicate emails.
export function readPeople(file: string): Person[] {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); // Excel adds a BOM
  const [header = [], ...rows] = parseCsv(text);
  const keys = header.map((name) => name.toLowerCase().replace(/\s+/g, '_'));
  const column = keys.findIndex((key) => /^e-?mail(_address)?$/.test(key));
  if (column === -1) throw new Error(`No "email" column in ${file}. Found: ${header.join(', ') || 'nothing'}`);

  const people = new Map<string, Person>();
  for (const row of rows) {
    const email = (row[column] ?? '').toLowerCase();
    if (!email || people.has(email)) continue;
    people.set(email, { ...Object.fromEntries(keys.map((key, i) => [key, row[i] ?? ''])), email });
  }
  return [...people.values()];
}
