# Contributing

Bug reports, fixes and new templates are welcome. For a larger change, open an issue first so we can agree on it before you spend time.

## Set up

You need Node.js 22.18 or newer.

```
npm install
npm run typecheck
npm test
```

The tests do not need a `.env` file or an AWS account, and they never send mail.

## Before you open a pull request

- `npm run typecheck` and `npm test` both pass.
- New behaviour has a test in `test/send.test.ts`.
- A changed option or template is updated in `README.md`, and in `README.bn.md` if you write Bengali.
- No credentials, recipient lists or real email addresses are included. Use `example.com` addresses.

## Code

- Node.js runs the TypeScript files directly, so use only types that can be stripped: no `enum`, no `namespace`. The typecheck reports these.
- Discuss a new runtime dependency in an issue first. The tool has two and should stay small.

## Templates

Use inline styles, `{{brand_...}}` for the sender's details and `{{link}}` for the button. Keep the unsubscribe link: a test checks for it.

To try a real send without mailing anyone, use the SES simulator address `success@simulator.amazonses.com`.
