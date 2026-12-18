import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Person } from './csv.ts';
import { explainError, type SmtpError } from './explain-error.ts';
import type { SentLog } from './sent-log.ts';
import { escapeHtml, fill, templateNames, type Content, type Values } from './template.ts';

export type Mail = Content & { to: string };
type Transport = { sendMail(mail: Mail): Promise<{ messageId: string }> };

export const DEFAULT_GAP_MS = 100; // at most 10 mails per second; the SES limit is 14
const DEFAULT_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 2000;

export const VERSION: string = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8')).version;

export const USAGE = `Usage: node src/send.ts <who> <what> [options]
  who:   --to a@x.com[,b@y.com]   or  --csv students.csv
  what:  --template <name>        or  --subject "Hi" --text "Hello" [--html "<p>Hello</p>"]
  templates: ${templateNames().join(', ')}
  options:
    --set key=value   fill {{key}}; can be repeated
    --log-key key     remember who got this campaign (default: the subject); tracks --to too
    --gap-ms n        wait n ms between mails (default: GAP_MS in .env, else 100)
    --dry-run         show who would get the mail and save the first HTML to preview.html
    --help, --version
  {{name}} is filled from the CSV column "name" or from --set name=...`;

// Practical address check: no leading/trailing/double dots, valid domain labels, 2+ letter TLD.
const EMAIL = /^[a-z0-9!#$%&'*+\/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+\/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && EMAIL.test(email) && email.slice(0, email.indexOf('@')).length <= 64;
}

// Reads a wait in milliseconds from a flag or .env. Empty means "not set".
export function parseGapMs(raw: string | undefined, source: string): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  if (!/^\d+$/.test(raw.trim())) throw new Error(`${source} must be a whole number of milliseconds, got "${raw}"`);
  return Number(raw.trim());
}

export function parseCli(args: string[]) {
  const option = { type: 'string' } as const;
  const { values } = parseArgs({
    args,
    options: {
      to: option,
      csv: option,
      template: option,
      subject: option,
      text: option,
      html: option,
      set: { type: 'string', multiple: true, default: [] },
      'log-key': option,
      'gap-ms': option,
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
    },
  });

  if (values.help || values.version) {
    return {
      help: values.help,
      version: values.version,
      people: undefined,
      csv: undefined,
      template: undefined,
      subject: undefined,
      text: undefined,
      html: undefined,
      shared: {} as Values,
      dryRun: false,
      logKey: undefined,
      gapMs: undefined,
    };
  }

  if (Boolean(values.to?.trim()) === Boolean(values.csv?.trim())) throw new Error('Give either --to or --csv');
  if (values.template) {
    if (values.text || values.html) throw new Error('--template already has the text, remove --text and --html');
  } else {
    for (const name of ['subject', 'text'] as const) {
      if (!values[name]?.trim()) throw new Error(`--${name} is required`);
    }
  }

  const shared: Values = {};
  for (const pair of values.set) {
    const [, key, value] = pair.match(/^([^=]+)=(.+)$/s) ?? [];
    if (!key || !value) throw new Error(`--set needs key=value, got "${pair}"`);
    shared[key.trim()] = value.trim();
  }

  const logKey = values['log-key']?.trim();
  if (values['log-key'] !== undefined && !logKey) throw new Error('--log-key must not be empty');
  const gapMs = parseGapMs(values['gap-ms'], '--gap-ms');

  const people: Person[] | undefined = values.to?.split(',').map((address) => ({ email: address.trim().toLowerCase() }));
  const invalid = (people ?? []).filter(({ email }) => !isValidEmail(email));
  if (invalid.length > 0) throw new Error(`Invalid email: ${invalid.map(({ email }) => `"${email}"`).join(', ')}`);

  const { csv, template, subject, text, html } = values;
  return { help: false, version: false, people, csv, template, subject, text, html, shared, dryRun: values['dry-run'], logKey, gapMs };
}

export type Cli = ReturnType<typeof parseCli>;

// Picks who still needs this mail and prints what is skipped.
export function pickPeople(people: Person[], unsubscribed: Set<string>, log?: SentLog): Person[] {
  const invalid = people.filter(({ email }) => !isValidEmail(email));
  const valid = people.filter(({ email }) => isValidEmail(email));
  const willing = valid.filter(({ email }) => !unsubscribed.has(email.toLowerCase()));
  const remaining = willing.filter(({ email }) => !log?.has(email));

  if (invalid.length > 0) console.error(`Skipped, invalid email: ${invalid.map(({ email }) => email).join(', ')}`);
  console.log(
    `${people.length} people, ${invalid.length} invalid, ${valid.length - willing.length} unsubscribed, ` +
      `${willing.length - remaining.length} already sent, ${remaining.length} to send`,
  );
  return remaining;
}

const BAD_HREF = /\bhref\s*=\s*["'](?!https:\/\/|mailto:)([^"']*)["']/i;
const BAD_SRC = /\bsrc\s*=\s*["'](?!https:\/\/|cid:)([^"']*)["']/i;
const CID_REF = /\bcid:([a-z0-9][a-z0-9_-]*)/gi;

// Builds every mail before the first one is sent, so nobody ever receives a raw {{placeholder}}.
export function buildMails(people: Person[], shared: Values, content: Content): Mail[] {
  const missing = new Map<string, Set<string>>();

  const mails = people.map((person) => {
    const values: Values = { ...person, ...shared };
    const onMissing = (key: string) => {
      missing.set(key, (missing.get(key) ?? new Set<string>()).add(person.email));
      return '';
    };
    const safe = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, escapeHtml(value)]));
    return {
      ...content,
      to: person.email,
      subject: fill(content.subject, values, onMissing),
      text: fill(content.text, values, onMissing),
      html: content.html && fill(content.html, safe, onMissing),
    };
  });

  if (missing.size > 0) {
    const lines = [...missing].map(([key, emails]) => `  {{${key}}} is empty for ${emails.size}, such as ${[...emails][0]}`);
    throw new Error(`nothing was sent, some values are missing:\n${lines.join('\n')}\nAdd --set key=value, fill the CSV column, or use a default: {{key|default}}`);
  }

  const attached = new Set((content.attachments ?? []).map((attachment) => attachment.cid));
  for (const { html } of mails) {
    if (!html) continue;
    const bad = BAD_HREF.exec(html) ?? BAD_SRC.exec(html);
    if (bad) throw new Error(`nothing was sent, links and images must start with https://, got "${bad[1]}"`);
    for (const match of html.matchAll(CID_REF)) {
      if (!attached.has(match[1]!)) throw new Error(`nothing was sent, image cid:${match[1]} has no attachment`);
    }
  }
  return mails;
}

type SendOptions = { gapMs?: number; retries?: number; retryDelayMs?: number };

function isTransient(err: SmtpError): boolean {
  const code = err.responseCode ?? 0;
  return code >= 400 && code < 500;
}

async function sendWithRetry(transport: Transport, mail: Mail, retries: number, retryDelayMs: number) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await transport.sendMail(mail);
    } catch (e) {
      const err = e as SmtpError;
      if (attempt >= retries || !isTransient(err)) throw err;
      const waitMs = retryDelayMs * (attempt + 1);
      console.error(`Retrying ${mail.to} in ${waitMs} ms (${explainError(err)})`);
      await sleep(waitMs);
    }
  }
}

// One mail per recipient, never faster than the SES rate limit. Returns true if every mail was accepted.
export async function sendAll(transport: Transport, mails: Mail[], log?: SentLog, options: SendOptions = {}): Promise<boolean> {
  const gapMs = options.gapMs ?? DEFAULT_GAP_MS;
  const retries = options.retries ?? DEFAULT_RETRIES;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  let sent = 0;

  for (const [i, mail] of mails.entries()) {
    if (i > 0 && gapMs > 0) await sleep(gapMs);
    let info: { messageId: string };
    try {
      info = await sendWithRetry(transport, mail, retries, retryDelayMs);
    } catch (e) {
      const err = e as SmtpError;
      console.error(`Failed for ${mail.to}: ${explainError(err)}`);

      // A 5xx reply (except 535 login) or 450 (mailbox unavailable) is about this one mail.
      // Login, network, quota and server errors would fail for everyone.
      const onlyThisMail = err.responseCode === 450 || ((err.responseCode ?? 0) >= 500 && err.responseCode !== 535);
      const notTried = mails.slice(i + 1).map(({ to }) => to);
      if (!onlyThisMail && notTried.length > 0) {
        console.error(log ? `Stopped. Not tried: ${notTried.length}. Run the same command again to continue.` : `Stopped. Not tried: ${notTried.join(', ')}`);
        break;
      }
      continue;
    }
    log?.add(mail.to, info.messageId); // outside the try: if the log cannot be written, the whole run must stop
    sent++;
    console.log(`Sent to ${mail.to}: ${info.messageId}`);
  }
  console.log(`Sent ${sent} of ${mails.length}`);
  return sent === mails.length;
}
