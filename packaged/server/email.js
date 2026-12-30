export async function sendDeliveryEmail({ to, downloadUrl, orderId }) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey || !to) return { sent: false, reason: 'not_configured' };

  const from = process.env.RESEND_FROM_EMAIL?.trim() || 'ScanFlow <receipts@evecount.com>';
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject: 'Your ScanFlow CSV is ready',
      text: [
        'Thanks for using ScanFlow.',
        `Order: ${orderId}`,
        `Download your CSV: ${downloadUrl}`,
        '',
        "Digital downloads are non-refundable once delivered, except in cases of technical error or duplicate charge—email gwen@evecount.com and we'll make it right.",
      ].join('\n'),
    }),
  });

  if (!response.ok) {
    return { sent: false, reason: `resend_${response.status}` };
  }
  return { sent: true };
}
