import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCli, type Mail } from '../src/campaign.ts';
import { run } from '../src/run.ts';

function fakeTransport() {
  const sent: Mail[] = [];
  return {
    sent,
    transport: {
      async sendMail(mail: Mail) {
        sent.push(mail);
        return { messageId: '<id>' };
      },
      close() {},
    },
  };
}

function tempDir(t: test.TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ses-run-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('dry run writes the preview, sends nothing and does not open the sent log', async (t) => {
  const dir = tempDir(t);
  const previewFile = path.join(dir, 'preview.html');
  const sentLogFile = path.join(dir, 'log.jsonl');
  const cli = parseCli(['--to', 'a@x.com', '--subject', 'Hi', '--text', 'Hello', '--html', '<p>Hi {{name|there}}</p>', '--dry-run']);
  let transportUsed = false;
  const code = await run(cli, {
    previewFile,
    unsubscribedFile: path.join(dir, 'missing.csv'),
    sentLogFile,
    createTransport: () => {
      transportUsed = true;
      return fakeTransport().transport;
    },
  });
  assert.equal(code, 0);
  assert.equal(transportUsed, false);
  assert.equal(fs.readFileSync(previewFile, 'utf8'), '<p>Hi there</p>');
  assert.equal(fs.existsSync(sentLogFile), false);
});

test('--to respects unsubscribed.csv', async (t) => {
  const dir = tempDir(t);
  const unsubscribedFile = path.join(dir, 'unsubscribed.csv');
  fs.writeFileSync(unsubscribedFile, 'email\na@x.com\n');
  const cli = parseCli(['--to', 'a@x.com,b@y.com', '--subject', 'Hi', '--text', 'Hello']);
  const { sent, transport } = fakeTransport();
  const code = await run(cli, { unsubscribedFile, sentLogFile: path.join(dir, 'log.jsonl'), createTransport: () => transport });
  assert.equal(code, 0);
  assert.deepEqual(sent.map((m) => m.to), ['b@y.com']);
});

test('the default sent-log key keeps {{name}} so one campaign has one key', async (t) => {
  const dir = tempDir(t);
  const csv = path.join(dir, 'people.csv');
  const logFile = path.join(dir, 'log.jsonl');
  fs.writeFileSync(csv, 'email,name\na@x.com,Rahim\nb@y.com,Karim\n');
  const cli = parseCli(['--csv', csv, '--subject', 'Hi {{name}}', '--text', 'Hello {{name}}', '--gap-ms', '0']);
  const { sent, transport } = fakeTransport();
  const code = await run(cli, { unsubscribedFile: path.join(dir, 'missing.csv'), sentLogFile: logFile, createTransport: () => transport });
  assert.equal(code, 0);
  assert.deepEqual(sent.map((m) => m.subject), ['Hi Rahim', 'Hi Karim']);
  const entries = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { subject: string; to: string });
  assert.deepEqual(entries.map((e) => e.subject), ['Hi {{name}}', 'Hi {{name}}']);
  assert.deepEqual(entries.map((e) => e.to), ['a@x.com', 'b@y.com']);
});

test('--log-key overrides the key and makes --to sends remember who got it', async (t) => {
  const dir = tempDir(t);
  const logFile = path.join(dir, 'log.jsonl');
  const args = ['--to', 'a@x.com', '--subject', 'Hi', '--text', 'Hello', '--log-key', 'promo'];
  const first = fakeTransport();
  const deps = { unsubscribedFile: path.join(dir, 'missing.csv'), sentLogFile: logFile };
  assert.equal(await run(parseCli(args), { ...deps, createTransport: () => first.transport }), 0);
  assert.equal(first.sent.length, 1);

  const second = fakeTransport();
  assert.equal(await run(parseCli(args), { ...deps, createTransport: () => second.transport }), 0);
  assert.equal(second.sent.length, 0);

  const entries = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { subject: string });
  assert.deepEqual(entries.map((e) => e.subject), ['promo']);
});
