import fs from 'node:fs';
import path from 'node:path';

type Entry = { at: string; subject: string; to: string; messageId: string };
export type SentLog = { has(to: string): boolean; add(to: string, messageId: string): void };

const DEFAULT_FILE = path.join(import.meta.dirname, '../sent-log.jsonl');

// Remembers who already got a campaign with this key, so a re-run skips them.
// The key is stored in the "subject" field so existing logs keep working.
export function openSentLog(key: string, file = DEFAULT_FILE): SentLog {
  fs.appendFileSync(file, ''); // fail before the first mail if the log is not writable
  const entries = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Entry);
  const sent = new Set(entries.filter((entry) => entry.subject === key).map((entry) => entry.to));

  return {
    has: (to) => sent.has(to),
    add: (to, messageId) =>
      fs.appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), subject: key, to, messageId })}\n`),
  };
}
