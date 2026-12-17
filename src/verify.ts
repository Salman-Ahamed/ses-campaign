import { explainError } from './explain-error.ts';
import { createMailer } from './mailer.ts';

try {
  const transport = createMailer();
  try {
    await transport.verify();
    console.log('SMTP OK');
  } finally {
    transport.close();
  }
} catch (err) {
  console.error(explainError(err as Error));
  process.exitCode = 1;
}
