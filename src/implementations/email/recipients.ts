import { Logging } from "@antelopejs/interface-core/logging";
import type { EmailAddress } from "@antelopejs/interface-email";

import { getSettings } from "./config";
import { Refusal } from "./refusal";

type Addresses = EmailAddress | EmailAddress[] | undefined;

const NEEDS_QUOTES = /[()<>[\]:;@\\,."]/;

const LINE_BREAK = /[\r\n]/;

/** Characters no single address holds, which would let one string carry several. */
const ADDRESS_BREAKERS = /[\s,;<>"]/;

/** The `Name <address>` form Resend takes. A name with a separator in it must be quoted, or it reads as another address. */
const NAMED_ADDRESS = /^(?:"(?:[^"\\]|\\.)*" *|[^"<>,;]*)<([^<>]*)>$/;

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

/** The address alone, without the name a string can carry. */
function addressOf(address: EmailAddress): string {
  const email = emailOf(address);
  return !isBareAddress(address) && address.name
    ? email
    : (NAMED_ADDRESS.exec(email)?.[1] ?? email);
}

function checkAddress(address: EmailAddress, field: string): void {
  const email = emailOf(address);
  if (LINE_BREAK.test(email) || ADDRESS_BREAKERS.test(addressOf(address))) {
    throw new Refusal(
      "INVALID_ADDRESS",
      `${JSON.stringify(email)} is not a single email address. Pass a display name as { email, name } and several addresses as an array`,
      field,
    );
  }
}

export function formatAddress(address: EmailAddress, field: string): string {
  checkAddress(address, field);
  if (isBareAddress(address) || !address.name) {
    return emailOf(address);
  }
  if (LINE_BREAK.test(address.name)) {
    throw new Refusal(
      "INVALID_ADDRESS",
      `The display name of "${address.email}" holds a line break`,
      field,
    );
  }
  const name = NEEDS_QUOTES.test(address.name)
    ? `"${address.name.replace(/[\\"]/g, "\\$&")}"`
    : address.name;
  return `${name} <${address.email}>`;
}

export function formatAddresses(
  addresses: Addresses,
  field: string,
): string[] | undefined {
  const list = toList(addresses);
  return list.length > 0
    ? list.map((address) => formatAddress(address, field))
    : undefined;
}

export function getFirstRecipient(to: Addresses): string {
  const [first] = toList(to);
  return first ? emailOf(first) : "";
}

function isAllowed(address: EmailAddress): boolean {
  const email = addressOf(address);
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
  const allowed = (field: "bcc" | "cc" | "to"): string[] | undefined =>
    formatAddresses(
      isOpen ? params[field] : toList(params[field]).filter(isAllowed),
      field,
    );
  const to = allowed("to");
  return {
    to,
    cc: allowed("cc"),
    bcc: allowed("bcc"),
    isFiltered: !to && toList(params.to).length > 0,
  };
}
