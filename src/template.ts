import fs from 'node:fs';
import path from 'node:path';
import { readEnv } from './config.ts';

export type Values = Record<string, string>;
export type Attachment = { filename: string; path: string; cid: string };
export type Content = {
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  list?: { unsubscribe: string };
  attachments?: Attachment[];
};

const DIR = path.join(import.meta.dirname, '../templates');
const PLACEHOLDER = /\{\{([^{}|]+)(?:\|([^{}]*))?\}\}/g;

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ESCAPES[c] ?? c);
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' };
const unescapeHtml = (s: string) => s.replace(/&(amp|lt|gt|quot|nbsp);/g, (whole, name: string) => ENTITIES[name] ?? whole);

// The sender's details that every template shows, as {{brand_name}} and so on.
export function loadBrand() {
  const env = readEnv('BRAND_NAME', 'BRAND_URL', 'BRAND_LOGO_URL', 'BRAND_ADDRESS', 'CONTACT_EMAIL');
  return {
    brand_name: env.BRAND_NAME,
    brand_url: env.BRAND_URL,
    brand_logo_url: env.BRAND_LOGO_URL,
    brand_address: env.BRAND_ADDRESS,
    contact_email: env.CONTACT_EMAIL, // gets replies and unsubscribe requests
  };
}
export type Brand = ReturnType<typeof loadBrand>;

// Replaces {{name}} and {{name|default}}. onMissing decides what to do when there is no value and no default.
export function fill(text: string, values: Values, onMissing: (key: string, whole: string) => string): string {
  return text.replace(
    PLACEHOLDER,
    (whole, key: string, fallback?: string) => values[key.trim()] || (fallback ?? onMissing(key.trim(), whole)),
  );
}

// Plain text version for mail apps that do not show HTML.
// shortcut: handles the simple tags used in templates/, use a library if templates need more.
function htmlToText(html: string): string {
  const text = html
    .replace(/^[^]*<body[^>]*>|<!--[^]*?-->/g, '')
    .replace(/\s+/g, ' ')
    .replace(/<a [^>]*href="(?:mailto:)?([^"?]*)[^"]*"[^>]*>(.*?)<\/a>/g, (_, href: string, label: string) => (/^(<[^>]*>|\s)*$/.test(label) ? '' : `${label}: ${href}`))
    .replace(/<br>|<\/(p|h1|h2|li|tr)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((line) => line.replace(/ +/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  return unescapeHtml(text);
}

export function templateNames(): string[] {
  return fs
    .readdirSync(DIR)
    .filter((file) => file.endsWith('.html'))
    .map((file) => file.slice(0, -5))
    .sort();
}

const IMAGE_TYPES = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
const CID_REF = /\bcid:([a-z0-9][a-z0-9_-]*)/gi;

// Local images referenced as <img src="cid:name"> are attached inline from templates/name.<ext>.
function loadAttachments(html: string, templateName: string): Attachment[] | undefined {
  const cids = new Set([...html.matchAll(CID_REF)].map((match) => match[1]!));
  const attachments: Attachment[] = [];
  for (const cid of cids) {
    const ext = IMAGE_TYPES.find((type) => fs.existsSync(path.join(DIR, cid + type)));
    if (!ext) throw new Error(`templates/${templateName}.html uses cid:${cid} but templates/${cid}.jpeg (or .jpg/.png/.webp/.gif) was not found`);
    attachments.push({ filename: cid + ext, path: path.join(DIR, cid + ext), cid });
  }
  return attachments.length > 0 ? attachments : undefined;
}

export function loadTemplate(name: string, brand: Brand): Content {
  const names = templateNames();
  if (!names.includes(name)) throw new Error(`No template "${name}". Available: ${names.join(', ')}`);

  const html = fs.readFileSync(path.join(DIR, `${name}.html`), 'utf8');
  const subject = unescapeHtml(html.match(/<title>([^]*?)<\/title>/)?.[1]?.trim() ?? '');
  if (!subject) throw new Error(`templates/${name}.html needs a <title>, it is the mail subject`);

  return {
    subject,
    html,
    text: htmlToText(html),
    replyTo: brand.contact_email,
    list: { unsubscribe: `${brand.contact_email}?subject=unsubscribe` },
    attachments: loadAttachments(html, name),
  };
}
