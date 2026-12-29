import type { JsonObject } from "@antelopejs/interface-email";

import { type ErrorAnswer, errorAnswer } from "./answers";
import { isObject, isText, toList } from "./json";

const ADDRESS = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
const NAMED_ADDRESS = /^(?:"(?:[^"\\]|\\.)*"|[^"<>@,]+) <([^<>]+)>$/;

interface HostedTemplate {
  from?: string;
  subject?: string;
}

const TEMPLATES = new Map<string, HostedTemplate>([
  [
    "order-confirmation",
    {
      from: "Shop <shop@resend.dev>",
      subject: "Your order",
    },
  ],
]);

function templateOf(email: JsonObject): HostedTemplate | undefined {
  return isObject(email.template) && isText(email.template.id)
    ? TEMPLATES.get(email.template.id)
    : undefined;
}

const invalid = (message: string): ErrorAnswer =>
  errorAnswer(422, "validation_error", message);

function addressOf(value: string): string {
  return NAMED_ADDRESS.exec(value)?.[1] ?? value;
}

function checkAddresses(email: JsonObject): ErrorAnswer | undefined {
  for (const field of ["from", "to", "cc", "bcc", "reply_to"]) {
    for (const address of toList(email[field])) {
      if (!isText(address) || !ADDRESS.test(addressOf(address))) {
        return invalid(
          `Invalid \`${field}\` field. The email address needs to follow the \`email@example.com\` or \`Name <email@example.com>\` format.`,
        );
      }
    }
  }
  return undefined;
}

function checkRequired(email: JsonObject): ErrorAnswer | undefined {
  const template = templateOf(email);
  const known: JsonObject = {
    from: template?.from,
    subject: template?.subject,
    ...email,
  };
  const missing = ["from", "to", "subject"].find((field) => !known[field]);
  if (missing) {
    return errorAnswer(
      422,
      "missing_required_field",
      `Missing \`${missing}\` field.`,
    );
  }
  return template || email.html !== undefined || email.text !== undefined
    ? undefined
    : errorAnswer(
        422,
        "missing_required_field",
        "Missing `html` or `text` field.",
      );
}

export function checkEmail(email: JsonObject): ErrorAnswer | undefined {
  return checkRequired(email) ?? checkAddresses(email);
}
