import { renderInlineTemplate } from "@antelopejs/interface-email";
import type {
  BatchEmailParams,
  BatchEmailResponse,
  EmailParams,
  EmailResponse,
  ProviderCapabilities,
  ProviderTemplate,
  TemplateEmailParams,
} from "@antelopejs/interface-email";

import { runBatch } from "./batch";
import { sendPrepared } from "./send";
import { Refusal } from "./refusal";
import { PROVIDER_NAME } from "./responses";
import {
  type PreparedEmail,
  prepareEmail,
  prepareHostedTemplate,
} from "./message";

const CAPABILITIES: ProviderCapabilities = {
  name: PROVIDER_NAME,
  maxRecipients: 50,
  maxEmailSize: 40_000_000,
  features: {
    batch: true,
    templates: true,
    providerTemplates: true,
    scheduling: true,
    openTracking: false,
    clickTracking: false,
    inlineAttachments: true,
    tags: true,
    metadata: true,
    priority: true,
  },
};

function isHosted(
  template: TemplateEmailParams["template"],
): template is ProviderTemplate {
  return "id" in template && template.id !== undefined;
}

function prepareTemplate(params: TemplateEmailParams): PreparedEmail {
  const { template, variables = {}, recipientVariables } = params;
  if (recipientVariables && Object.keys(recipientVariables).length > 0) {
    throw Refusal.unsupported(
      "recipientVariables",
      "One Resend email has one set of variables. Send one template per recipient instead",
    );
  }
  if (isHosted(template)) {
    return prepareHostedTemplate(params, template);
  }
  const content = renderInlineTemplate(template.content, variables);
  return prepareEmail({
    ...params,
    ...(template.type === "html" ? { html: content } : { text: content }),
  });
}

export function Send(params: EmailParams): Promise<EmailResponse> {
  return sendPrepared(() => prepareEmail(params));
}

export function SendBatch(
  params: BatchEmailParams,
): Promise<BatchEmailResponse> {
  return runBatch(params);
}

export function SendTemplate(
  params: TemplateEmailParams,
): Promise<EmailResponse> {
  return sendPrepared(() => prepareTemplate(params));
}

export function GetCapabilities(): Promise<ProviderCapabilities> {
  return Promise.resolve(CAPABILITIES);
}
