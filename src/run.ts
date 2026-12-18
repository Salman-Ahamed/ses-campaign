import fs from 'node:fs';
import path from 'node:path';
import { buildMails, DEFAULT_GAP_MS, parseGapMs, pickPeople, sendAll, type Cli, type Mail } from './campaign.ts';
import { readPeople } from './csv.ts';
import { createMailer } from './mailer.ts';
import { openSentLog } from './sent-log.ts';
import { fill, loadBrand, loadTemplate, type Content } from './template.ts';

const ROOT = path.join(import.meta.dirname, '..');
const UNSUBSCRIBED_FILE = path.join(ROOT, 'unsubscribed.csv');
const PREVIEW_FILE = path.join(ROOT, 'preview.html');

export type RunTransport = {
  sendMail(mail: Mail): Promise<{ messageId: string }>;
  close(): void;
};

export type RunDeps = {
  unsubscribedFile?: string;
  previewFile?: string;
  sentLogFile?: string;
  createTransport?: () => RunTransport;
};

// Returns the process exit code: 0 when everything worked, 1 when a send failed.
export async function run(cli: Cli, deps: RunDeps = {}): Promise<number> {
  let content: Content = { subject: cli.subject ?? '', text: cli.text ?? '', html: cli.html };
  let shared = cli.shared;
  if (cli.template) {
    const brand = loadBrand();
    const template = loadTemplate(cli.template, brand);
    content = { ...template, subject: cli.subject ?? template.subject };
    shared = { ...shared, ...brand };
  }

  // The default log key keeps {{name}} as it is, so one campaign has one key for everybody.
  const logKey = cli.logKey ?? fill(content.subject, shared, (_, whole) => whole);
  const log = cli.csv || cli.logKey ? openSentLog(logKey, deps.sentLogFile) : undefined;
  const unsubscribedFile = deps.unsubscribedFile ?? UNSUBSCRIBED_FILE;
  const unsubscribed = new Set(fs.existsSync(unsubscribedFile) ? readPeople(unsubscribedFile).map(({ email }) => email) : []);

  const people = pickPeople(cli.people ?? readPeople(cli.csv!), unsubscribed, log);
  const mails = buildMails(people, shared, content);
  const [first] = mails;
  if (!first) return 0;

  if (cli.dryRun) {
    console.log(['Dry run, nothing sent. Would send to:', ...mails.map(({ to }) => to)].join('\n'));
    console.log(`\nFirst mail:\nSubject: ${first.subject}\n\n${first.text}`);
    if (first.html) {
      const previewFile = deps.previewFile ?? PREVIEW_FILE;
      let preview = first.html;
      for (const attachment of first.attachments ?? []) {
        const relative = path.relative(path.dirname(previewFile), attachment.path).split(path.sep).join('/');
        preview = preview.replaceAll(`cid:${attachment.cid}`, relative);
      }
      fs.writeFileSync(previewFile, preview);
      console.log(`\nOpen in a browser to see the design: ${previewFile}`);
    }
    return 0;
  }

  const gapMs = cli.gapMs ?? parseGapMs(process.env.GAP_MS, 'GAP_MS in .env') ?? DEFAULT_GAP_MS;
  const transport: RunTransport = deps.createTransport ? deps.createTransport() : createMailer();
  try {
    return (await sendAll(transport, mails, log, { gapMs })) ? 0 : 1;
  } finally {
    transport.close();
  }
}
