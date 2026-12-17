import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Person } from './csv.ts';
import { explainError, type SmtpError } from './explain-error.ts';
import type { SentLog } from './sent-log.ts';
import { escapeHtml, fill, type Content, type Values } from './template.ts';

export type Mail = Content & { to: string };
type Transport = { sendMail(mail: Mail): Promise<{ messageId: string }> };

const GAP_MS = 100; // at most 10 mails per second; the SES limit is 14

export const USAGE = `Usage: node src/send.ts <who> <what> [--set key=value ...] [--dry-run]
  who:   --to a@x.com[,b@y.com]   or  --csv students.csv
  what:  --template new-batch     or  --subject "Hi" --text "Hello" [--html "<p>Hello</p>"]
  {{name}} is filled from the CSV column "name" or from --set name=...`;
const EMAIL = /^[^\s@,;:<>()"[\]\\]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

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
      'dry-run': { type: 'boolean', default: false },
    },
  });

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

  const people: Person[] | undefined = values.to?.split(',').map((address) => ({ email: address.trim() }));
  const invalid = (people ?? []).filter(({ email }) => !EMAIL.test(email));
  if (invalid.length > 0) throw new Error(`Invalid email: ${invalid.map(({ email }) => `"${email}"`).join(', ')}`);

  const { csv, template, subject, text, html } = values;
  return { people, csv, template, subject, text, html, shared, dryRun: values['dry-run'] };
}

// Picks who still needs this mail and prints what is skipped.
export function pickPeople(people: Person[], unsubscribed: Set<string>, log?: SentLog): Person[] {
  const invalid = people.filter(({ email }) => !EMAIL.test(email));
  const valid = people.filter(({ email }) => EMAIL.test(email));
  const willing = valid.filter(({ email }) => !unsubscribed.has(email.toLowerCase()));
  const remaining = willing.filter(({ email }) => !log?.has(email));

  if (invalid.length > 0) console.error(`Skipped, invalid email: ${invalid.map(({ email }) => email).join(', ')}`);
  console.log(
    `${people.length} people, ${invalid.length} invalid, ${valid.length - willing.length} unsubscribed, ` +
      `${willing.length - remaining.length} already sent, ${remaining.length} to send`,
  );
  return remaining;
}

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

  const badLink = mails.map(({ html }) => html?.match(/href="(?!https:\/\/|mailto:)([^"]*)"/)).find(Boolean);
  if (badLink) throw new Error(`nothing was sent, links must start with https://, got "${badLink[1]}"`);
  return mails;
}

// One mail per recipient, never faster than the SES rate limit. Returns true if every mail was accepted.
export async function sendAll(transport: Transport, mails: Mail[], log?: SentLog): Promise<boolean> {
  let sent = 0;

  for (const [i, mail] of mails.entries()) {
    if (i > 0) await sleep(GAP_MS);
    let info: { messageId: string };
    try {
      info = await transport.sendMail(mail);
    } catch (e) {
      const err = e as SmtpError;
      console.error(`Failed for ${mail.to}: ${explainError(err)}`);

      // A 5xx reply is about this one mail. Login, network and quota errors would fail for everyone.
      const onlyThisMail = (err.responseCode ?? 0) >= 500 && err.responseCode !== 535;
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
