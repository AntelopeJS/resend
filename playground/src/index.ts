import { Send } from "@antelopejs/interface-email";
import { Logging } from "@antelopejs/interface-core/logging";

const REQUIRED = ["RESEND_API_KEY", "RESEND_FROM"];

const RESEND_INBOX = "delivered+playground@resend.dev";

export function construct(): void {
  Logging.Info("Email playground initialized");
}

export async function start(): Promise<void> {
  const missing = REQUIRED.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    Logging.Error(`Set ${missing.join(" and ")} to send the test email`);
    return;
  }

  const to = process.env.TEST_EMAIL || RESEND_INBOX;
  Logging.Info(`=== Sending test email (to: ${to}) ===`);

  const result = await Send({
    to,
    subject: "[Resend test] Email test",
    html: `
      <h1>Test email</h1>
      <p>This email tests the Resend module of AntelopeJS.</p>
      <p><a href="https://antelopejs.com">Visit AntelopeJS</a></p>
    `,
    text: "This email tests the Resend module of AntelopeJS.",
    tags: ["playground-test"],
  });

  if (result.success) {
    Logging.Info(`Email accepted. Message ID: ${result.messageId}`);
  } else {
    Logging.Error("Failed to send email:", result.error?.message);
  }
}
