import { readFile } from "node:fs/promises";
import type { Attachment } from "@antelopejs/interface-email";

import { Refusal } from "./refusal";

export interface ResendAttachment {
  filename: string;
  content_type?: string;
  content_id?: string;
  content?: string;
  path?: string;
}

async function readAttachedFile(attachment: {
  filename: string;
  path: string;
}): Promise<string> {
  try {
    return await readFile(attachment.path, "base64");
  } catch (error) {
    throw new Refusal(
      "ATTACHMENT_UNREADABLE",
      `Cannot read attachment "${attachment.filename}": ${
        error instanceof Error ? error.message : String(error)
      }`,
      "attachments",
    );
  }
}

interface Source {
  content?: Buffer | string;
  encoding?: "base64";
  path?: string;
  url?: string;
}

async function loadSource(
  attachment: Attachment,
): Promise<Pick<ResendAttachment, "content" | "path">> {
  const { content, encoding, path, url }: Source = attachment;
  if (url !== undefined) {
    return { path: url };
  }
  if (path !== undefined) {
    const { filename } = attachment;
    return { content: await readAttachedFile({ filename, path }) };
  }
  if (encoding !== undefined) {
    return { content: content?.toString() };
  }
  return { content: content && Buffer.from(content).toString("base64") };
}

export function checkAttachments(attachments: Attachment[]): void {
  const unreferenced = attachments.find(({ inline, cid }) => inline && !cid);
  if (unreferenced) {
    throw Refusal.unsupported(
      "attachments",
      `Inline attachment "${unreferenced.filename}" needs a cid: Resend embeds an image only through its content ID`,
    );
  }
}

export function loadAttachments(
  attachments: Attachment[],
): Promise<ResendAttachment[]> {
  return Promise.all(
    attachments.map(async (attachment) => ({
      filename: attachment.filename,
      content_type: attachment.contentType,
      content_id: attachment.cid,
      ...(await loadSource(attachment)),
    })),
  );
}
