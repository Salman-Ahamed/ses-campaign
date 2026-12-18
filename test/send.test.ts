import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMails, parseCli, pickPeople, sendAll, type Mail } from '../src/campaign.ts';
import { readEnv } from '../src/config.ts';
import { parseCsv, readPeople } from '../src/csv.ts';
import { explainError, type SmtpError } from '../src/explain-error.ts';
import { openSentLog } from '../src/sent-log.ts';
import { fill, loadTemplate } from '../src/template.ts';

const BRAND = {
  brand_name: 'Example School',
  brand_url: 'https://example.com',
  brand_logo_url: 'https://example.com/logo.png',
  brand_address: 'Dhaka, Bangladesh',
  contact_email: 'support@example.com',
};
const args = (to: string) => ['--to', to, '--subject', 'Hi', '--text', 'Hello'];
const smtpError = (message: string, responseCode?: number, code?: string): SmtpError => Object.assign(new Error(message), { responseCode, code });
const mailTo = (to: string): Mail => ({ to, subject: 'Hi', text: 'Hello' });

// Fake transport: no test ever opens a connection or sends mail.
function fakeTransport(errors: Record<string, Error> = {}) {
  const calls: { to: string; at: number }[] = [];
  return {
    calls,
    async sendMail(mail: Mail) {
      calls.push({ to: mail.to, at: Date.now() });
      const error = errors[mail.to];
      if (error) throw error;
      return { messageId: '<id>' };
    },
  };
}

test('parses recipients and rejects bad input', () => {
  assert.deepEqual(parseCli(args('a@x.com, b@y.com')).people, [{ email: 'a@x.com' }, { email: 'b@y.com' }]);
  for (const bad of ['nope', 'a@x', 'a@x.com,', 'A <a@x.com>', 'a@x.com b@y.com']) {
    assert.throws(() => parseCli(args(bad)), /Invalid email/, bad);
  }
  assert.throws(() => parseCli(['--to', 'a@x.com', '--text', 'x']), /--subject is required/);
  assert.throws(() => parseCli([...args('a@x.com'), '--csv', 'a.csv']), /either --to or --csv/);
  assert.throws(() => parseCli([...args('a@x.com'), '--set', 'price']), /key=value/);
  assert.throws(() => parseCli([...args('a@x.com'), '--template', 'discount']), /remove --text/);
  assert.deepEqual(parseCli([...args('a@x.com'), '--set', 'link=https://x.com/?a=b']).shared, { link: 'https://x.com/?a=b' });
});

test('sends one mail per recipient, at most 10 per second, and continues after a rejected address', async () => {
  const transport = fakeTransport({ 'a@x.com': smtpError('554 Email address is not verified.', 554) });
  assert.equal(await sendAll(transport, [mailTo('a@x.com'), mailTo('b@y.com')]), false);
  assert.deepEqual(transport.calls.map((c) => c.to), ['a@x.com', 'b@y.com']);
  assert.ok(transport.calls[1]!.at - transport.calls[0]!.at >= 90);
});

test('stops when the error would hit every recipient', async () => {
  const transport = fakeTransport({ 'a@x.com': smtpError('Invalid login: 535', 535, 'EAUTH') });
  assert.equal(await sendAll(transport, [mailTo('a@x.com'), mailTo('b@y.com')]), false);
  assert.equal(transport.calls.length, 1);
});

test('explains the common SES errors', () => {
  const cases: [SmtpError, RegExp][] = [
    [smtpError('Invalid login: 535 Authentication Credentials Invalid', 535, 'EAUTH'), /Login failed/],
    [smtpError('554 Message rejected: Email address is not verified.', 554), /not verified/],
    [smtpError('454 Throttling failure: Daily message quota exceeded.', 454), /Daily quota/],
    [smtpError('454 Throttling failure: Maximum sending rate exceeded.', 454), /too fast/],
    [smtpError('Connection timeout', undefined, 'ETIMEDOUT'), /2587/],
    [smtpError('connect ECONNREFUSED 127.0.0.1:587', undefined, 'ESOCKET'), /2587/],
    [smtpError('something else'), /^something else$/],
  ];
  for (const [err, expected] of cases) assert.match(explainError(err), expected);
});

test('reads the email column from a CSV', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ses-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const file = path.join(dir, 'a.csv');

  fs.writeFileSync(file, '\uFEFFName,Email\r\n"Rahim, ""R""\nKhan",A@x.com\r\n\r\nKarim, b@y.com\r\nAgain,a@X.com\r\nNone,\r\n');
  assert.deepEqual(readPeople(file), [
    { name: 'Rahim, "R"\nKhan', email: 'a@x.com' },
    { name: 'Karim', email: 'b@y.com' },
  ]);
  assert.equal(parseCsv('"Rahim, ""R""",x')[0]?.[0], 'Rahim, "R"');
  assert.throws(() => parseCsv('a,"b'), /never closed/);

  fs.writeFileSync(file, 'Name,Phone\nA,1\n');
  assert.throws(() => readPeople(file), /No "email" column/);
});

test('a re-run sends only to those who did not get this subject', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ses-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const csv = path.join(dir, 'a.csv');
  const logFile = path.join(dir, 'log.jsonl');
  fs.writeFileSync(csv, 'email\na@x.com\nb@y.com\nbad\nout@x.com\nc@z.com\n');
  const run = async (subject: string, transport: ReturnType<typeof fakeTransport>) => {
    const log = openSentLog(subject, logFile);
    const people = pickPeople(readPeople(csv), new Set(['out@x.com']), log);
    await sendAll(transport, buildMails(people, {}, { subject, text: 'x' }), log);
    return transport.calls.map((c) => c.to);
  };

  const broken = fakeTransport({ 'b@y.com': smtpError('Connection timeout', undefined, 'ETIMEDOUT') });
  assert.deepEqual(await run('Hi', broken), ['a@x.com', 'b@y.com']);
  assert.deepEqual(await run('Hi', fakeTransport()), ['b@y.com', 'c@z.com']);
  assert.deepEqual(await run('Hi', fakeTransport()), []);
  assert.deepEqual(await run('Other', fakeTransport()), ['a@x.com', 'b@y.com', 'c@z.com']);
});

test('fills values and refuses to build a mail with a missing one', () => {
  const people = [{ email: 'a@x.com', name: '<b>R</b>' }, { email: 'b@y.com', name: '' }];
  const content = { subject: '{{name|Student}}: {{course}}', text: 'Hi {{name|Student}}', html: '<p>{{name|Student}}</p>' };
  const [a, b] = buildMails(people, { course: 'JS' }, content) as [Mail, Mail];
  assert.equal(a.subject, '<b>R</b>: JS');
  assert.equal(a.html, '<p>&lt;b&gt;R&lt;/b&gt;</p>');
  assert.equal(b.text, 'Hi Student');
  assert.throws(() => buildMails(people, {}, content), /nothing was sent[^]*{{course}} is empty for 2/);
  assert.equal(fill('{{name}} {{course}}', { course: 'JS' }, (_, whole) => whole), '{{name}} JS');
});

test('every template renders with no placeholder left and an unsubscribe link', () => {
  const values = Object.fromEntries(
    ['course', 'start_date', 'deadline', 'price', 'old_price', 'discount', 'coupon', 'topic', 'date', 'time'].map((key) => [key, 'A & $& B']),
  );
  const shared = { ...values, ...BRAND, link: 'https://example.com/join', banner_url: 'https://example.com/banner.png' };
  const names = fs
    .readdirSync(path.join(import.meta.dirname, '../templates'))
    .filter((f) => f.endsWith('.html'))
    .map((f) => f.slice(0, -5));
  for (const name of names) {
    const [mail] = buildMails([{ email: 'a@x.com', name: '<i>R</i>' }], shared, loadTemplate(name, BRAND)) as [Mail];
    assert.ok(mail.html);
    assert.ok(!/[<>]|&amp;/.test(mail.text.replace('<i>R</i>', '')), name);
    assert.ok(!/{{|}}/.test(mail.subject + mail.html + mail.text), name);
    assert.ok(mail.html.includes('mailto:support@example.com') && mail.html.includes('href="https://example.com/join"') && mail.html.includes('A &amp; $&amp; B'), name);
    assert.ok(!mail.html.includes('<i>R</i>'), name);
    assert.ok(mail.list?.unsubscribe === 'support@example.com?subject=unsubscribe' && mail.text.includes('আনসাবস্ক্রাইব করুন: support@example.com'), name);
  }
  assert.throws(() => buildMails([{ email: 'a@x.com' }], { ...shared, link: 'javascript:alert(1)' }, loadTemplate('masterclass', BRAND)), /https/);
  assert.throws(() => loadTemplate('nope', BRAND), /Available: .*discount/);
});

test('names an empty setting without printing any value', () => {
  process.env.TEST_SET = 'secret-value';
  assert.throws(() => readEnv('TEST_SET', 'TEST_EMPTY'), (err: Error) => /TEST_EMPTY/.test(err.message) && !/TEST_SET|secret-value/.test(err.message));
});
