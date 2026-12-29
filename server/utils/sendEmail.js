import nodemailer from "nodemailer";

const sanitizeRecipient = (to, fallbackEmail) => {
  let recipient = to ? String(to).trim() : fallbackEmail;
  if (
    !recipient ||
    recipient.includes("example.com") ||
    recipient.includes("citizen.gov.in") ||
    !recipient.includes("@")
  ) {
    recipient = fallbackEmail;
  }
  return recipient;
};

const sanitizeSubject = (subject) =>
  subject
    ? String(subject)
        .replace(/^[\u{1F300}-\u{1FAFF}\u2600-\u27BF\s]+/u, "")
        .trim() || String(subject)
    : "Smart Civic Notification";

const sendViaBrevoApi = async ({ apiKey, senderEmail, senderName, to, subject, html, text }) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": apiKey,
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        replyTo: { name: "Smart Civic Helpdesk", email: senderEmail },
        to: [{ email: to }],
        subject,
        htmlContent: html,
        textContent: text,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        success: false,
        provider: "brevo",
        error: data?.message || `Brevo HTTP ${res.status}`,
      };
    }

    console.log(`✅ Live Email sent via Brevo HTTPS API to ${to} (ID: ${data.messageId})`);
    return { success: true, liveSent: true, provider: "brevo", messageId: data.messageId };
  } catch (err) {
    clearTimeout(timer);
    return {
      success: false,
      provider: "brevo",
      error: err.name === "AbortError" ? "Brevo API timeout" : err.message,
    };
  }
};

const sendViaResendApi = async ({ apiKey, senderEmail, senderName, to, subject, html, text }) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const fromHeader = process.env.RESEND_FROM?.trim() || `${senderName} <onboarding@resend.dev>`;
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from: fromHeader,
        reply_to: senderEmail,
        to: [to],
        subject,
        html,
        text,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        success: false,
        provider: "resend",
        error: data?.message || `Resend HTTP ${res.status}`,
      };
    }

    console.log(`✅ Live Email sent via Resend HTTPS API to ${to} (ID: ${data.id})`);
    return { success: true, liveSent: true, provider: "resend", messageId: data.id };
  } catch (err) {
    clearTimeout(timer);
    return {
      success: false,
      provider: "resend",
      error: err.name === "AbortError" ? "Resend API timeout" : err.message,
    };
  }
};

export const sendEmail = async ({ to, subject, html }) => {
  const senderEmail =
    process.env.EMAIL_FROM?.trim() ||
    process.env.EMAIL_USER?.trim() ||
    "attendancesystemcec@gmail.com";
  const senderName = "Smart Civic Portal";
  const senderPass = process.env.EMAIL_PASS?.trim();
  const brevoKey = process.env.BREVO_API_KEY?.trim();
  const resendKey = process.env.RESEND_API_KEY?.trim();

  const recipient = sanitizeRecipient(to, senderEmail);
  const plainText = html ? html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : subject;
  const cleanSubject = sanitizeSubject(subject);

  // 1. Brevo HTTPS API (Recommended for Render Free Tier — Port 443, sends to ANY email, 300/day free)
  if (brevoKey) {
    const result = await sendViaBrevoApi({
      apiKey: brevoKey,
      senderEmail,
      senderName,
      to: recipient,
      subject: cleanSubject,
      html,
      text: plainText,
    });
    if (result.success) return result;
    console.error("❌ Brevo email error:", result.error);
  }

  // 2. Resend HTTPS API (Port 443 fallback)
  if (resendKey) {
    const result = await sendViaResendApi({
      apiKey: resendKey,
      senderEmail,
      senderName,
      to: recipient,
      subject: cleanSubject,
      html,
      text: plainText,
    });
    if (result.success) return result;
    console.error("❌ Resend email error:", result.error);
  }

  // 3. Gmail SMTP via Nodemailer (works locally or on paid Render plans; note Render Free blocks ports 25/465/587)
  if (
    senderEmail &&
    senderPass &&
    senderEmail !== "dev@example.com" &&
    senderPass !== "devpass"
  ) {
    try {
      const transporter = nodemailer.createTransport({
        service: "gmail",
        auth: {
          user: process.env.EMAIL_USER?.trim() || senderEmail,
          pass: senderPass,
        },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 10000,
      });

      const info = await transporter.sendMail({
        from: `"${senderName}" <${process.env.EMAIL_USER?.trim() || senderEmail}>`,
        replyTo: `"Smart Civic Helpdesk" <${senderEmail}>`,
        to: recipient,
        subject: cleanSubject,
        text: plainText,
        html,
      });
      console.log(`✅ Live Email dispatched via Gmail SMTP to ${recipient} (Message ID: ${info.messageId})`);
      return { success: true, liveSent: true, provider: "gmail-smtp", messageId: info.messageId };
    } catch (err) {
      console.error("❌ Gmail SMTP dispatch error:", err.message);
      return {
        success: false,
        liveSent: false,
        provider: "gmail-smtp",
        error: `${err.message} (Note: Render Free tier blocks outbound SMTP ports 25/465/587. Use BREVO_API_KEY for HTTPS email delivery.)`,
      };
    }
  }

  // 4. Honest fallback: NO live email provider configured
  console.log(`\n================= 📧 EMAIL NOT SENT (NO PROVIDER CONFIGURED) =================`);
  console.log(`TO: ${recipient}`);
  console.log(`SUBJECT: ${cleanSubject}`);
  console.log(`STATUS: Console-only fallback (set BREVO_API_KEY or RESEND_API_KEY on Render)`);
  console.log(`==============================================================================\n`);
  return {
    success: false,
    liveSent: false,
    mode: "console",
    provider: "none",
    error: "No live email provider configured on the server. Add BREVO_API_KEY (recommended for Render Free) or EMAIL_USER + EMAIL_PASS (local/paid SMTP).",
  };
};
