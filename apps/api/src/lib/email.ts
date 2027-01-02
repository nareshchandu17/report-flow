import { env } from '../config/env';

export interface SendPasswordResetEmailParams {
  toEmail: string;
  toName: string;
  resetUrl: string;
}

export async function sendPasswordResetEmail({
  toEmail,
  toName,
  resetUrl,
}: SendPasswordResetEmailParams): Promise<{ sent: boolean; skipped?: boolean }> {
  if (!env.BREVO_API_KEY || !env.EMAIL_FROM) {
    console.warn(
      JSON.stringify({
        level: 'warn',
        event: 'password_reset_email_skipped',
        reason: 'BREVO_API_KEY or EMAIL_FROM is not configured',
      })
    );
    return { sent: false, skipped: true };
  }

  const safeName = toName || 'there';
  const textContent = [
    `Hi ${safeName},`,
    '',
    'We received a request to reset your ReportFlow password.',
    'Use the link below within 30 minutes to choose a new password:',
    '',
    resetUrl,
    '',
    'If you did not request this, you can safely ignore this email.',
  ].join('\n');

  const htmlContent = `
<!doctype html>
<html>
  <body style="margin:0;padding:32px;background:#fafafa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111111;">
    <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e5e5e5;border-radius:12px;padding:32px;">
      <div style="font-family:Georgia,'Times New Roman',serif;font-size:20px;letter-spacing:-0.03em;margin-bottom:20px;">ReportFlow</div>
      <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:24px;font-weight:400;margin:0 0 12px;">Reset your password</h1>
      <p style="font-size:14px;line-height:1.6;color:#525252;margin:0 0 24px;">
        Hi ${escapeHtml(safeName)}, we received a request to reset your ReportFlow password. Click the button below within 30 minutes to choose a new password.
      </p>
      <a href="${escapeHtml(resetUrl)}" style="display:inline-block;background:#111111;color:#ffffff;text-decoration:none;font-size:14px;font-weight:500;padding:12px 24px;border-radius:8px;">
        Reset password
      </a>
      <p style="font-size:12px;line-height:1.6;color:#737373;margin:24px 0 0;border-top:1px solid #ececec;padding-top:16px;">
        If you did not request a password reset, you can safely ignore this email.
      </p>
    </div>
  </body>
</html>`.trim();

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': env.BREVO_API_KEY,
    },
    body: JSON.stringify({
      sender: {
        name: env.EMAIL_FROM_NAME,
        email: env.EMAIL_FROM,
      },
      to: [{ email: toEmail, name: safeName }],
      subject: 'Reset your ReportFlow password',
      textContent,
      htmlContent,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'password_reset_email_failed',
        status: res.status,
        detail: errText.slice(0, 300),
      })
    );
    return { sent: false };
  }

  return { sent: true };
}

export interface SendVerificationEmailParams {
  toEmail: string;
  toName: string;
  verifyUrl: string;
}

export async function sendVerificationEmail({
  toEmail,
  toName,
  verifyUrl,
}: SendVerificationEmailParams): Promise<{ sent: boolean; skipped?: boolean }> {
  if (!env.BREVO_API_KEY || !env.EMAIL_FROM) {
    console.warn(
      JSON.stringify({
        level: 'warn',
        event: 'verification_email_skipped',
        reason: 'BREVO_API_KEY or EMAIL_FROM is not configured',
      })
    );
    return { sent: false, skipped: true };
  }

  const safeName = toName || 'there';
  const textContent = [
    `Hi ${safeName},`,
    '',
    'Please verify your email address for ReportFlow using the link below (expires in 24 hours):',
    '',
    verifyUrl,
    '',
    'If you did not create this account, you can safely ignore this email.',
  ].join('\n');

  const htmlContent = `
<!doctype html>
<html>
  <body style="margin:0;padding:32px;background:#fafafa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111111;">
    <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e5e5e5;border-radius:12px;padding:32px;">
      <div style="font-family:Georgia,'Times New Roman',serif;font-size:20px;letter-spacing:-0.03em;margin-bottom:20px;">ReportFlow</div>
      <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:24px;font-weight:400;margin:0 0 12px;">Verify your email</h1>
      <p style="font-size:14px;line-height:1.6;color:#525252;margin:0 0 24px;">
        Hi ${escapeHtml(safeName)}, confirm your email address to activate your ReportFlow account. This link expires in 24 hours.
      </p>
      <a href="${escapeHtml(verifyUrl)}" style="display:inline-block;background:#111111;color:#ffffff;text-decoration:none;font-size:14px;font-weight:500;padding:12px 24px;border-radius:8px;">
        Verify email
      </a>
      <p style="font-size:12px;line-height:1.6;color:#737373;margin:24px 0 0;border-top:1px solid #ececec;padding-top:16px;">
        If you did not create a ReportFlow account, you can safely ignore this email.
      </p>
    </div>
  </body>
</html>`.trim();

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': env.BREVO_API_KEY,
    },
    body: JSON.stringify({
      sender: { name: env.EMAIL_FROM_NAME, email: env.EMAIL_FROM },
      to: [{ email: toEmail, name: safeName }],
      subject: 'Verify your ReportFlow email',
      textContent,
      htmlContent,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'verification_email_failed',
        status: res.status,
        detail: errText.slice(0, 300),
      })
    );
    return { sent: false };
  }

  return { sent: true };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
