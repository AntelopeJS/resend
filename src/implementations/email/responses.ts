import type { EmailError, EmailResponse } from "@antelopejs/interface-email";

import type { ResendEmail } from "./message";

export const PROVIDER_NAME = "resend";

export interface RetryKey {
  value: string;
  isSuppliedByCaller: boolean;
  option: string;
}

export function failed(error: EmailError): EmailResponse {
  return {
    success: false,
    status: "failed",
    error,
    timestamp: new Date(),
    provider: PROVIDER_NAME,
  };
}

export function undecided(error: EmailError, key: RetryKey): EmailResponse {
  return {
    ...failed({
      code: "UNKNOWN_OUTCOME",
      message: `${error.message.replace(/\.$/, "")}. Resend may have accepted the email. To retry without sending it twice, repeat the same call within 24 hours with ${key.option} "${key.value}"`,
      retryable: key.isSuppliedByCaller,
    }),
    status: "unknown",
  };
}

export function accepted(email: ResendEmail, messageId: string): EmailResponse {
  return {
    success: true,
    status: email.scheduled_at ? "scheduled" : "queued",
    messageId,
    timestamp: new Date(),
    provider: PROVIDER_NAME,
  };
}

export function filtered(): EmailResponse {
  return {
    success: true,
    status: "queued",
    timestamp: new Date(),
    provider: PROVIDER_NAME,
  };
}
