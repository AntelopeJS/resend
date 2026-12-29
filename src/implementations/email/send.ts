import { randomUUID } from "node:crypto";
import type { EmailResponse } from "@antelopejs/interface-email";

import { post } from "./api";
import { loadAttachments } from "./attachments";
import type { PreparedEmail } from "./message";
import { toEmailError } from "./refusal";
import {
  type RetryKey,
  accepted,
  failed,
  filtered,
  undecided,
} from "./responses";

export interface CreatedEmail {
  id: string;
}

export function isCreatedEmail(body: unknown): body is CreatedEmail {
  return (
    typeof body === "object" &&
    body !== null &&
    "id" in body &&
    typeof body.id === "string"
  );
}

export async function sendOne(
  { email, attachments }: PreparedEmail,
  requestKey: string,
  retryKey: RetryKey,
): Promise<EmailResponse> {
  const outcome = await post(
    {
      path: "/emails",
      body:
        attachments.length > 0
          ? { ...email, attachments: await loadAttachments(attachments) }
          : email,
      idempotencyKey: requestKey,
    },
    isCreatedEmail,
  );
  switch (outcome.kind) {
    case "accepted":
      return accepted(email, outcome.data.id);
    case "refused":
      return failed(outcome.error);
    case "unknown":
      return undecided(outcome.error.message, retryKey);
  }
}

export function messageKey(callersKey: string | undefined): RetryKey {
  return {
    value: callersKey ?? randomUUID(),
    isSuppliedByCaller: callersKey !== undefined,
    option: "providerOptions.idempotencyKey",
  };
}

export async function sendPrepared(
  prepare: () => PreparedEmail,
): Promise<EmailResponse> {
  try {
    const prepared = prepare();
    if (prepared.isFiltered) {
      return filtered();
    }
    const key = messageKey(prepared.idempotencyKey);
    return await sendOne(prepared, key.value, key);
  } catch (error) {
    return failed(toEmailError(error));
  }
}
