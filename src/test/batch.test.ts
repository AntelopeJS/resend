import assert from "node:assert/strict";
import { type BatchEmailMessage, SendBatch } from "@antelopejs/interface-email";

import { ANSWERS } from "./stand-in/answers";
import { SENDER, inbox } from "./support/target";
import { reconfigure, standIn, useResend, useStandIn } from "./support/suite";

const FILE = { filename: "a.txt", content: Buffer.from("a") };

function message(
  index: number,
  overrides: Partial<BatchEmailMessage> = {},
): BatchEmailMessage {
  return {
    to: inbox(`m${index}`),
    subject: `Message ${index}`,
    text: "Hello",
    batchId: `id-${index}`,
    ...overrides,
  };
}

function messages(count: number): BatchEmailMessage[] {
  return Array.from({ length: count }, (_, index) => message(index));
}

const invalid = { to: "not-an-address" };

describe("SendBatch", () => {
  useResend();

  it("sends the valid messages and reports each refused one at its index", async () => {
    const result = await SendBatch({
      messages: [
        message(0, invalid),
        message(1),
        message(2, { attachments: [FILE] }),
        message(3, invalid),
        message(4),
      ],
    });

    assert.deepEqual(
      result.responses.map(({ index, batchId, recipient, success }) => [
        index,
        batchId,
        recipient,
        success,
      ]),
      [
        [0, "id-0", "not-an-address", false],
        [1, "id-1", inbox("m1"), true],
        [2, "id-2", inbox("m2"), true],
        [3, "id-3", "not-an-address", false],
        [4, "id-4", inbox("m4"), true],
      ],
    );
    assert.deepEqual(
      [result.success, result.total, result.successful, result.failed],
      [false, 5, 3, 2],
    );
    const ids = result.responses.flatMap(({ messageId }) => messageId ?? []);
    assert.equal(new Set(ids).size, 3);
    assert.equal(result.responses[0].error?.code, "validation_error");
  });
});

describe("SendBatch requests", () => {
  useStandIn();

  const paths = (): string[] => standIn().requests.map(({ path }) => path);

  it("sends 100 messages in one native batch call", async () => {
    const result = await SendBatch({ messages: messages(100) });

    assert.equal(result.successful, 100);
    assert.deepEqual(paths(), ["/emails/batch"]);
  });

  it("splits 201 messages into batches of 100, 100 and 1", async () => {
    const result = await SendBatch({ messages: messages(201) });

    assert.equal(result.successful, 201);
    assert.deepEqual(
      result.responses.map(({ index }) => index),
      messages(201).map((_, index) => index),
    );
    assert.deepEqual(paths(), Array(3).fill("/emails/batch"));
    const sizes = standIn().requests.map(({ body }) => [body].flat().length);
    assert.deepEqual(
      sizes.toSorted((a, b) => a - b),
      [1, 100, 100],
    );
    assert.equal(standIn().emails.length, 201);
  });

  it("sends messages with attachments one by one, and the others together", async () => {
    const result = await SendBatch({
      messages: [message(0), message(1, { attachments: [FILE] }), message(2)],
    });

    assert.equal(result.successful, 3);
    assert.deepEqual(paths().toSorted(), ["/emails", "/emails/batch"]);
  });

  it("reports only the scheduled messages of a batch as scheduled", async () => {
    const sendAt = new Date(Date.now() + 60_000);

    const { responses } = await SendBatch({
      messages: [message(0), message(1, { schedule: { sendAt } })],
    });

    assert.deepEqual(
      responses.map(({ status }) => status),
      ["queued", "scheduled"],
    );
  });

  it("refuses a message it cannot honour and sends the others", async () => {
    const { responses } = await SendBatch({
      messages: [message(0, { messageId: "<own@acme.dev>" }), message(1)],
    });

    assert.equal(responses[0].error?.field, "messageId");
    assert.equal(responses[1].success, true);
  });

  it("skips a filtered message without an ID", async () => {
    reconfigure({ emailWhitelist: ["\\+m1@"] });

    const { responses } = await SendBatch({ messages: messages(2) });

    assert.deepEqual(
      responses.map(({ success, messageId }) => [success, !!messageId]),
      [
        [true, false],
        [true, true],
      ],
    );
    assert.equal(standIn().emails.length, 1);
  });

  it("answers an empty batch without a request", async () => {
    const result = await SendBatch({ messages: [] });

    assert.deepEqual([result.success, result.total], [true, 0]);
    assert.equal(standIn().requests.length, 0);
  });

  it("fails only the messages of the request Resend refused", async () => {
    standIn().faults.push({ createsEmails: false, then: ANSWERS.dailyQuota });

    const result = await SendBatch({ messages: messages(101) });

    const failed = result.responses.filter(({ success }) => !success);
    assert.ok(failed.length === 100 || failed.length === 1);
    assert.equal(result.failed, failed.length);
    assert.equal(standIn().emails.length, 101 - failed.length);
    assert.equal(failed[0].error?.code, "daily_quota_exceeded");
  });

  it("reports the messages it sent when another request cannot be built", async () => {
    const unserializable = Object.assign("Hello", {
      toJSON(): never {
        throw new Error("unserializable text");
      },
    });

    const { responses } = await SendBatch({
      messages: [
        message(0, { attachments: [FILE] }),
        message(1, { text: unserializable }),
      ],
    });

    assert.deepEqual(
      responses.map(({ success, error }) => [success, error?.code]),
      [
        [true, undefined],
        [false, "SEND_FAILED"],
      ],
    );
    assert.equal(standIn().emails.length, 1);
  });

  it("reports every message as unknown when the answer holds too few IDs", async () => {
    standIn().outage = {
      createsEmails: true,
      then: { status: 200, body: { data: [{ id: "only-one" }] } },
    };

    const { responses } = await SendBatch({ messages: messages(2) });

    assert.deepEqual(
      responses.map(({ status, messageId }) => [status, messageId]),
      [
        ["unknown", undefined],
        ["unknown", undefined],
      ],
    );
  });
});

describe("SendBatch defaults", () => {
  useStandIn();

  it("applies the defaults under each message", async () => {
    await SendBatch({
      defaults: { from: "shop@resend.dev", tags: ["news"], subject: "Default" },
      messages: [message(0), message(1, { from: SENDER, tags: ["own"] })],
    });

    assert.deepEqual(
      standIn().emails.map(({ from, subject, tags }) => [from, subject, tags]),
      [
        ["shop@resend.dev", "Message 0", [{ name: "news", value: "true" }]],
        [SENDER, "Message 1", [{ name: "own", value: "true" }]],
      ],
    );
  });

  it("keeps a default where a message holds the field as undefined", async () => {
    await SendBatch({
      defaults: { from: "shop@resend.dev", tags: ["news"] },
      messages: [message(0, { from: undefined, tags: undefined })],
    });

    assert.deepEqual(
      standIn().emails.map(({ from, tags }) => [from, tags]),
      [["shop@resend.dev", [{ name: "news", value: "true" }]]],
    );
  });
});

describe("SendBatch idempotency", () => {
  useStandIn();

  it("sends nothing twice when a batch is repeated with its key", async () => {
    const batch = {
      defaults: { providerOptions: { idempotencyKey: "news/7" } },
      messages: [...messages(101), message(101, { attachments: [FILE] })],
    };

    const first = await SendBatch(batch);
    const second = await SendBatch(batch);

    assert.equal(first.successful, 102);
    assert.equal(standIn().emails.length, 102);
    assert.deepEqual(
      second.responses.map(({ messageId }) => messageId),
      first.responses.map(({ messageId }) => messageId),
    );
  });

  it("sends a message with its own key alone, under that key", async () => {
    await SendBatch({
      messages: [
        message(0),
        message(1, { providerOptions: { idempotencyKey: "order/1" } }),
      ],
    });

    const alone = standIn().requests.find(({ path }) => path === "/emails");
    assert.equal(alone?.headers["idempotency-key"], "order/1");
  });
});

describe("SendBatch with continueOnError false", () => {
  useStandIn();

  const codes = async (batch: BatchEmailMessage[]) => {
    const { responses } = await SendBatch({
      messages: batch,
      continueOnError: false,
    });
    return responses.map(({ success, error }) =>
      success ? "sent" : error?.code,
    );
  };

  it("stops at the first failure and says which messages were not tried", async () => {
    const batch = [
      message(0, { attachments: [FILE] }),
      message(1, { ...invalid, attachments: [FILE] }),
      message(2),
    ];

    assert.deepEqual(await codes(batch), [
      "sent",
      "validation_error",
      "NOT_ATTEMPTED",
    ]);
  });

  it("sends none of a native batch that holds an invalid message", async () => {
    assert.deepEqual(await codes([message(0), message(1, invalid)]), [
      "validation_error",
      "validation_error",
    ]);
    assert.equal(standIn().emails.length, 0);
  });

  it("sends nothing when the module refuses a message itself", async () => {
    assert.deepEqual(
      await codes([message(0), message(1, { messageId: "<own@acme.dev>" })]),
      ["NOT_ATTEMPTED", "UNSUPPORTED_OPTION"],
    );
    assert.equal(standIn().requests.length, 0);
  });
});
