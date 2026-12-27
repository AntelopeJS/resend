import { randomUUID } from "node:crypto";
import type {
  BatchEmailMessage,
  BatchEmailParams,
  BatchEmailResponse,
  EmailParams,
  EmailResponse,
} from "@antelopejs/interface-email";

import { post } from "./api";
import { readIdempotencyKey } from "./options";
import { toEmailError } from "./refusal";
import { getFirstRecipient } from "./recipients";
import { type PreparedEmail, prepareEmail } from "./message";
import {
  type RetryKey,
  accepted,
  failed,
  filtered,
  undecided,
} from "./responses";
import { type CreatedEmail, isCreatedEmail, messageKey, sendOne } from "./send";

const BATCH_LIMIT = 100;

const CONCURRENCY = 4;

interface Entry {
  index: number;
  prepared: PreparedEmail;
}

interface PlannedRequest {
  isBatch: boolean;
  entries: Entry[];
}

interface BatchContext {
  key: RetryKey;
  continueOnError: boolean;
}

interface BatchCreated {
  data: CreatedEmail[];
  errors?: { index: number; message: string }[];
}

function isItemError(
  value: unknown,
): value is { index: number; message: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "index" in value &&
    typeof value.index === "number" &&
    "message" in value &&
    typeof value.message === "string"
  );
}

function isBatchCreated(body: unknown): body is BatchCreated {
  return (
    typeof body === "object" &&
    body !== null &&
    "data" in body &&
    Array.isArray(body.data) &&
    body.data.every(isCreatedEmail) &&
    (!("errors" in body) ||
      (Array.isArray(body.errors) && body.errors.every(isItemError)))
  );
}

function planRequests(entries: Entry[]): PlannedRequest[] {
  const isBatchable = ({ prepared }: Entry): boolean =>
    prepared.attachments.length === 0 && prepared.idempotencyKey === undefined;
  const batchable = entries.filter(isBatchable);
  const requests: PlannedRequest[] = entries
    .filter((entry) => !isBatchable(entry))
    .map((entry) => ({ isBatch: false, entries: [entry] }));
  for (let start = 0; start < batchable.length; start += BATCH_LIMIT) {
    requests.push({
      isBatch: true,
      entries: batchable.slice(start, start + BATCH_LIMIT),
    });
  }
  return requests.toSorted((a, b) => a.entries[0].index - b.entries[0].index);
}

function readBatch(
  entries: Entry[],
  { data, errors = [] }: BatchCreated,
  key: RetryKey,
): EmailResponse[] {
  const messages = new Map(
    errors.map(({ index, message }) => [index, message]),
  );
  const acceptedIds = data.map(({ id }) => id);
  const isComplete = acceptedIds.length + messages.size === entries.length;
  return entries.map(({ prepared }, position) => {
    const message = messages.get(position);
    if (message !== undefined) {
      return failed({ code: "validation_error", message, retryable: false });
    }
    const id = isComplete ? acceptedIds.shift() : undefined;
    return id === undefined
      ? undecided(
          {
            code: "INVALID_RESPONSE",
            message: `Resend answered ${data.length} IDs for ${entries.length} emails`,
          },
          key,
        )
      : accepted(prepared.email, id);
  });
}

async function sendBatch(
  entries: Entry[],
  requestKey: string,
  { key, continueOnError }: BatchContext,
): Promise<EmailResponse[]> {
  const outcome = await post(
    {
      path: "/emails/batch",
      body: entries.map(({ prepared }) => prepared.email),
      idempotencyKey: requestKey,
      headers: {
        "x-batch-validation": continueOnError ? "permissive" : "strict",
      },
    },
    isBatchCreated,
  );
  if (outcome.kind === "accepted") {
    return readBatch(entries, outcome.data, key);
  }
  return entries.map(() =>
    outcome.kind === "refused"
      ? failed(outcome.error)
      : undecided(outcome.error, key),
  );
}

async function execute(
  { isBatch, entries }: PlannedRequest,
  context: BatchContext,
): Promise<EmailResponse[]> {
  const [{ index, prepared }] = entries;
  const requestKey = `${context.key.value}/${index}`;
  try {
    if (isBatch) {
      return await sendBatch(entries, requestKey, context);
    }
    const { idempotencyKey } = prepared;
    return [
      idempotencyKey === undefined
        ? await sendOne(prepared, requestKey, context.key)
        : await sendOne(prepared, idempotencyKey, messageKey(idempotencyKey)),
    ];
  } catch (error) {
    return entries.map(() => failed(toEmailError(error)));
  }
}

function withDefaults(
  message: BatchEmailMessage,
  defaults: Partial<EmailParams>,
): BatchEmailMessage {
  const given = Object.entries(message).filter(
    ([, value]) => value !== undefined,
  );
  return { ...message, ...defaults, ...Object.fromEntries(given) };
}

function batchKey(defaults: BatchEmailParams["defaults"]): RetryKey {
  const callersKey = readIdempotencyKey(defaults?.providerOptions);
  return {
    value: callersKey ?? randomUUID(),
    isSuppliedByCaller: callersKey !== undefined,
    option: "defaults.providerOptions.idempotencyKey",
  };
}

function notAttempted(): EmailResponse {
  return failed({
    code: "NOT_ATTEMPTED",
    message: "Not sent: an earlier message failed and continueOnError is false",
    retryable: true,
  });
}

async function drain<T>(
  queue: T[],
  workers: number,
  run: (item: T) => Promise<boolean>,
): Promise<void> {
  let isStopped = false;
  const work = async (): Promise<void> => {
    while (!isStopped) {
      const item = queue.shift();
      if (item === undefined) {
        return;
      }
      if (!(await run(item))) {
        isStopped = true;
      }
    }
  };
  await Promise.all(Array.from({ length: workers }, work));
}

async function sendAll(params: BatchEmailParams): Promise<EmailResponse[]> {
  const { messages, defaults = {} } = params;
  const continueOnError = params.continueOnError ?? true;
  const context: BatchContext = { key: batchKey(defaults), continueOnError };
  const { providerOptions: _, ...shared } = defaults;

  const results = new Map<number, EmailResponse>();
  const entries: Entry[] = [];
  messages.forEach((message, index) => {
    try {
      const prepared = prepareEmail(withDefaults(message, shared));
      if (prepared.isFiltered) {
        results.set(index, filtered());
      } else {
        entries.push({ index, prepared });
      }
    } catch (error) {
      results.set(index, failed(toEmailError(error)));
    }
  });

  const canContinue = (responses: Iterable<EmailResponse>): boolean =>
    continueOnError || [...responses].every(({ success }) => success);
  if (canContinue(results.values())) {
    await drain(
      planRequests(entries),
      continueOnError ? CONCURRENCY : 1,
      async (request) => {
        const responses = await execute(request, context);
        responses.forEach((response, position) =>
          results.set(request.entries[position].index, response),
        );
        return canContinue(responses);
      },
    );
  }
  return messages.map(
    (_message, index) => results.get(index) ?? notAttempted(),
  );
}

export async function runBatch(
  params: BatchEmailParams,
): Promise<BatchEmailResponse> {
  const { messages, defaults } = params;
  let results: EmailResponse[];
  try {
    results = await sendAll(params);
  } catch (error) {
    results = messages.map(() => failed(toEmailError(error)));
  }
  const responses = messages.map((message, index) => ({
    ...results[index],
    batchId: message.batchId,
    index,
    recipient: getFirstRecipient(message.to ?? defaults?.to),
  }));
  const successful = responses.filter(({ success }) => success).length;
  return {
    success: successful === messages.length,
    total: messages.length,
    successful,
    failed: messages.length - successful,
    responses,
  };
}
