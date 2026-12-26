import type {
  Attachment,
  EmailParams,
  JsonObject,
  ProviderTemplate,
  TemplateEmailParams,
} from "@antelopejs/interface-email";

import { getSettings } from "./config";
import { Refusal } from "./refusal";
import { checkAttachments } from "./attachments";
import {
  type ResendTag,
  checkTracking,
  readHeaders,
  readIdempotencyKey,
  readSchedule,
  readTags,
} from "./options";
import {
  type Recipients,
  formatAddress,
  formatAddresses,
  resolveRecipients,
} from "./recipients";

export interface ResendEmail {
  from?: string;
  to?: string[];
  cc?: string[];
  bcc?: string[];
  reply_to?: string[];
  subject?: string;
  html?: string;
  text?: string;
  template?: { id: string; variables?: JsonObject };
  headers?: Record<string, string>;
  tags?: ResendTag[];
  scheduled_at?: string;
}

export interface PreparedEmail {
  email: ResendEmail;
  attachments: Attachment[];
  idempotencyKey: string | undefined;
  isFiltered: boolean;
}

type Envelope = Omit<EmailParams, "html" | "subject" | "text"> & {
  subject?: string;
};

function resolveSender(from: EmailParams["from"]): string | undefined {
  const sender = from ?? getSettings().defaultSender;
  return sender && formatAddress(sender, "from");
}

function buildEnvelope(params: Envelope, recipients: Recipients): ResendEmail {
  checkTracking(params.tracking);
  return {
    from: resolveSender(params.from),
    to: recipients.to,
    cc: recipients.cc,
    bcc: recipients.bcc,
    reply_to: formatAddresses(params.replyTo, "replyTo"),
    subject: params.subject,
    headers: readHeaders(params),
    tags: readTags(params),
    scheduled_at: readSchedule(params.schedule),
  };
}

function prepare(
  params: Envelope,
  content: Pick<ResendEmail, "html" | "template" | "text">,
): PreparedEmail {
  const attachments = params.attachments ?? [];
  checkAttachments(attachments);
  const recipients = resolveRecipients(params);
  return {
    email: { ...buildEnvelope(params, recipients), ...content },
    attachments,
    idempotencyKey: readIdempotencyKey(params.providerOptions),
    isFiltered: recipients.isFiltered,
  };
}

export function prepareEmail(params: Envelope & EmailContent): PreparedEmail {
  const prepared = prepare(params, { html: params.html, text: params.text });
  if (!prepared.email.from) {
    throw new Refusal(
      "MISSING_SENDER",
      "No sender address provided and no default sender configured",
      "from",
    );
  }
  return prepared;
}

export type EmailContent = Pick<EmailParams, "html" | "text">;

export function prepareHostedTemplate(
  params: TemplateEmailParams,
  template: ProviderTemplate,
): PreparedEmail {
  if (template.version !== undefined) {
    throw Refusal.unsupported(
      "template.version",
      "Resend sends the published version of a template and no other",
    );
  }
  return prepare(params, {
    template: { id: template.id, variables: params.variables },
  });
}
