export type SmtpError = Error & { code?: string; responseCode?: number };

// Nodemailer reports a refused connection as ESOCKET, so the message is checked as well as the code.
export function explainError(err: SmtpError): string {
  const text = `${err.code ?? ''} ${err.responseCode ?? ''} ${err.message}`;

  if (/\b535\b/.test(text)) {
    return 'Login failed (535): SES_USER or SES_PASS is wrong. Use the SMTP credentials from the .csv, not AWS access keys.';
  }
  if (/address is not verified/i.test(text)) {
    return 'Address not verified: MAIL_FROM must use a domain verified in SES, in the same region as SES_HOST. If the account is in the Sandbox, the recipient must be verified too.';
  }
  if (/daily message quota exceeded/i.test(text)) {
    return 'Daily quota exceeded: you reached the SES 24-hour limit (see the SES Account dashboard). Try again later.';
  }
  if (/maximum sending rate exceeded/i.test(text)) {
    return 'Sending too fast: you passed the SES per-second limit. Wait a moment and try again.';
  }
  if (/ETIMEDOUT|ECONNREFUSED/.test(text)) {
    return 'Cannot connect: your network may be blocking this port. Set SES_PORT=2587 in .env and try again.';
  }
  return err.message;
}
