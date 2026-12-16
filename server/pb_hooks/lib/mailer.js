// Hook-side mail sending, shared by the cron jobs and later tasks (e.g. the R5 review summary).
// PocketBase/goja only.

// Sends one mail through PocketBase's mail client. Returns false (nothing sent) when SMTP is
// disabled; throws when the send itself fails.
function sendMail(app, to, subject, text, html) {
  var settings = app.settings();
  if (!settings.smtp.enabled) return false;
  var msg = {
    from: { address: settings.meta.senderAddress, name: settings.meta.senderName },
    to: [{ address: to }],
    subject: subject,
    text: text,
  };
  if (html) msg.html = html;
  app.newMailClient().send(new MailerMessage(msg));
  return true;
}

function appUrl(app) {
  return String(app.settings().meta.appURL || '').replace(/\/+$/, '');
}

module.exports = { sendMail: sendMail, appUrl: appUrl };
