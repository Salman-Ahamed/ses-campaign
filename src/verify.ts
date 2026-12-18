import { explainError } from './explain-error.ts';
import { createMailer, verifyMailer } from './mailer.ts';

try {
  await verifyMailer(createMailer());
  console.log('SMTP OK');
} catch (err) {
  console.error(explainError(err as Error));
  process.exitCode = 1;
}
