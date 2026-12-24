import { Logging } from "@antelopejs/interface-core/logging";
import type { EmailAddress } from "@antelopejs/interface-email";

import { getSettings } from "./config";

type Addresses = EmailAddress | EmailAddress[] | undefined;

const NEEDS_QUOTES = /[()<>[\]:;@\\,."]/;

function toList(addresses: Addresses): EmailAddress[] {
  if (!addresses) {
    return [];
  }
  return Array.isArray(addresses) ? addresses : [addresses];
}

function isBareAddress(address: EmailAddress): address is string {
  return typeof address === "string";
}

function emailOf(address: EmailAddress): string {
  return isBareAddress(address) ? address : address.email;
}

export function formatAddress(address: EmailAddress): string {
  if (isBareAddress(address) || !address.name) {
    return emailOf(address);
  }
  const name = NEEDS_QUOTES.test(address.name)
    ? `"${address.name.replace(/[\\"]/g, "\\$&")}"`
    : address.name;
  return `${name} <${address.email}>`;
}

export function formatAddresses(addresses: Addresses): string[] | undefined {
  const list = toList(addresses);
  return list.length > 0 ? list.map(formatAddress) : undefined;
}

export function getFirstRecipient(to: Addresses): string {
  const [first] = toList(to);
  return first ? emailOf(first) : "";
}

function isAllowed(address: EmailAddress): boolean {
  const email = emailOf(address);
  const allowed = getSettings().whitelist.some((entry) => entry.test(email));
  if (!allowed) {
    Logging.Warn(`[resend] Recipient "${email}" filtered by whitelist`);
  }
  return allowed;
}

export interface Recipients {
  to: string[] | undefined;
  cc: string[] | undefined;
  bcc: string[] | undefined;
  isFiltered: boolean;
}

export function resolveRecipients(params: {
  to: Addresses;
  cc?: Addresses;
  bcc?: Addresses;
}): Recipients {
  const isOpen = getSettings().whitelist.length === 0;
  const allowed = (addresses: Addresses): string[] | undefined =>
    formatAddresses(isOpen ? addresses : toList(addresses).filter(isAllowed));
  const to = allowed(params.to);
  return {
    to,
    cc: allowed(params.cc),
    bcc: allowed(params.bcc),
    isFiltered: !to && toList(params.to).length > 0,
  };
}
