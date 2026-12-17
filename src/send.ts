import fs from 'node:fs';
import path from 'node:path';
import { buildMails, parseCli, pickPeople, sendAll, USAGE } from './campaign.ts';
import { readPeople } from './csv.ts';
import { createMailer } from './mailer.ts';
import { openSentLog } from './sent-log.ts';
import { fill, loadBrand, loadTemplate, type Content } from './template.ts';

const UNSUBSCRIBED_FILE = path.join(import.meta.dirname, '../unsubscribed.csv');
const PREVIEW_FILE = path.join(import.meta.dirname, '../preview.html');

async function run(cli: ReturnType<typeof parseCli>) {
  let content: Content = { subject: cli.subject ?? '', text: cli.text ?? '', html: cli.html };
  let shared = cli.shared;
  if (cli.template) {
    const brand = loadBrand();
    const template = loadTemplate(cli.template, brand);
    content = { ...template, subject: cli.subject ?? template.subject };
    shared = { ...shared, ...brand };
  }

  // The log key keeps {{name}} as it is, so one campaign has one key for everybody.
  const log = cli.csv ? openSentLog(fill(content.subject, shared, (_, whole) => whole)) : undefined;
  const unsubscribed = new Set(fs.existsSync(UNSUBSCRIBED_FILE) ? readPeople(UNSUBSCRIBED_FILE).map(({ email }) => email) : []);

  const people = pickPeople(cli.people ?? readPeople(cli.csv!), unsubscribed, log);
  const mails = buildMails(people, shared, content);
  const [first] = mails;
  if (!first) return;

  if (cli.dryRun) {
    console.log(['Dry run, nothing sent. Would send to:', ...mails.map(({ to }) => to)].join('\n'));
    console.log(`\nFirst mail:\nSubject: ${first.subject}\n\n${first.text}`);
    if (first.html) {
      fs.writeFileSync(PREVIEW_FILE, first.html);
      console.log(`\nOpen in a browser to see the design: ${PREVIEW_FILE}`);
    }
    return;
  }

  const transport = createMailer();
  try {
    if (!(await sendAll(transport, mails, log))) process.exitCode = 1;
  } finally {
    transport.close();
  }
}

let cli: ReturnType<typeof parseCli> | undefined;
try {
  cli = parseCli(process.argv.slice(2));
} catch (err) {
  console.error(`${(err as Error).message}\n${USAGE}`);
  process.exitCode = 1;
}

if (cli) {
  try {
    await run(cli);
  } catch (err) {
    console.error(`Stopped: ${(err as Error).message}`);
    process.exitCode = 1;
  }
}
