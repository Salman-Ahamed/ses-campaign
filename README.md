# SES Campaign

[বাংলা](README.bn.md)

A small command line tool that sends personalised email campaigns through Amazon SES SMTP. Give it a CSV and an HTML template, and everyone gets their own mail.

- **Safe to re-run:** it remembers who already got a campaign, so a stopped run continues where it ended.
- **No half-filled mails:** if one value is missing for one person, nothing is sent.
- **Respects opt-outs:** every template has an unsubscribe link, and people in `unsubscribed.csv` are always skipped.
- **Preview first:** `--dry-run` shows who would get the mail and what it looks like.

Written in TypeScript and run directly by Node.js, with no build step. It has two runtime dependencies: Nodemailer and dotenv.

## Setup

You need Node.js 22.18 or newer, and an AWS account with a domain verified in SES.

1. Run `npm install`.
2. Copy `.env.example` to `.env`.
3. In the SES console, open **SMTP settings** and create SMTP credentials. Put them in `.env` as `SES_USER` and `SES_PASS`. These are not your AWS access keys.
4. Set `SES_HOST` to your region and `MAIL_FROM` to an address on your verified domain.
5. To use the templates, fill in the `BRAND_...` settings and `CONTACT_EMAIL`. Replies and unsubscribe requests go to `CONTACT_EMAIL`.

Check the connection. This sends no mail:

```
npm run verify
```

## Send to a few people

```
node src/send.ts --to "a@example.com,b@example.com" --subject "Hi" --text "Hello"
```

Add `--html "<p>Hello</p>"` for an HTML version. Each person gets a separate mail. The tool does not remember `--to` sends, so running the command again sends the mail again; pass `--log-key <key>` to remember them.

`node src/send.ts --help` lists the options and templates; `--version` prints the version.

## Send to a CSV

The first line of the CSV holds the column names, and one of them must be `email`:

```
email,name
rahim@example.com,Rahim
karim@example.com,Karim
```

Check the list first, then run the same command without `--dry-run`:

```
node src/send.ts --csv people.csv --subject "Hi {{name|there}}" --text "Hello" --dry-run
```

- Invalid addresses are skipped and listed. Duplicates get one mail.
- Accepted mails are recorded in `sent-log.jsonl`. If a run stops, run the same command again and only the rest get the mail.
- The record is kept **per key**: the subject by default, or the value of `--log-key`. Use a new subject for a new campaign, or people who got the old one are skipped.
- A temporary 4xx error is retried twice with backoff (2 seconds, then 4 seconds). A mailbox that still answers 450 is skipped; login, quota, network and server errors stop the run so you can fix the problem and run the same command again.
- Do not run two sends at the same time, and do not delete `sent-log.jsonl`.

## Templates

The templates in `templates/` are written in Bengali for an online school. Use them as they are, or copy one and change the text.

| Template      | For                        | Values it needs                                            |
| ------------- | -------------------------- | ---------------------------------------------------------- |
| `new-batch`   | A new course batch         | course, start_date, deadline, price, link                  |
| `discount`    | A coupon                   | course, discount, deadline, old_price, price, coupon, link |
| `masterclass` | A free live class          | topic, date, time, link                                    |
| `last-call`   | The enrollment deadline    | course, deadline, start_date, link                         |
| `bijoy-offer` | A short limited-time offer | none (all text is fixed in the template)                  |

`bijoy-offer` is written for one campaign (course, coupon code and link are fixed in the HTML), so it needs no `--set`. `templates/bijoy-offer.png` is shown as a small bordered image (180px) above the button and is attached inline, so no URL is needed.

```
node src/send.ts --csv people.csv --template masterclass --set "topic=AI Agents" --set "date=25 December" --set "time=9 PM" --set "link=https://example.com/class" --dry-run
```

With a template, `--dry-run` also writes the first mail to `preview.html`. Open it in a browser to check the design.

**How values are filled**

- `{{name}}` takes the CSV column `name`, or `--set name=...`. If both exist, `--set` wins.
- `{{name|Student}}` uses "Student" when there is no name.
- `{{brand_name}}`, `{{brand_url}}`, `{{brand_logo_url}}`, `{{brand_address}}` and `{{contact_email}}` come from `.env`.

**Make your own:** copy an `.html` file in `templates/`. The `<title>` is the mail subject. Use inline `style="..."`, because many mail apps ignore other CSS. The plain text version is made for you. Keep the unsubscribe link. For a local image, save it as `templates/<name>.jpeg` (or `.jpg`, `.png`, `.webp`, `.gif`) and use `<img src="cid:<name>">`; the tool attaches it inline.

## Unsubscribes

Requests arrive as mail at `CONTACT_EMAIL`. Add each address to `unsubscribed.csv`, which has an `email` line at the top and then one address per line. This step is manual, so check the mailbox after each campaign.

Only mail people who agreed to hear from you. A high bounce or complaint rate can make AWS pause your account.

## Limits

- The tool sends at most 10 mails per second (`GAP_MS` 100). If your SES limit is lower, set `GAP_MS` in `.env`, or pass `--gap-ms 1000`.
- New SES accounts are in the sandbox: verified recipients only, 200 mails a day, 1 per second. Set `GAP_MS=1000` in `.env` (or pass `--gap-ms 1000`) there, and request production access in the SES console before you mail anyone else.
- There is no open or click tracking, no scheduling and no file attachments (images from `templates/` are attached inline).

## If it cannot connect

Your network may block port 587. Set `SES_PORT=2587` in `.env`.

## Keep private data private

`.env`, CSV files, `sent-log.jsonl` and `preview.html` hold credentials or personal data. They are in `.gitignore`; never commit them. If an SMTP password leaks, delete those credentials in the AWS console and create new ones.

## Development

```
npm run typecheck
npm test
```

The tests never connect to SES or send mail. See [CONTRIBUTING.md](CONTRIBUTING.md) to take part and [SECURITY.md](SECURITY.md) to report a security problem.

## License

[MIT](LICENSE)
