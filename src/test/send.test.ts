import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import {
  type Attachment,
  type EmailParams,
  GetCapabilities,
  Send,
  SendBatch,
} from "@antelopejs/interface-email";

import { SENDER, inbox } from "./support/target";
import { STAND_IN_API_KEY } from "./stand-in/server";
import { reconfigure, standIn, useResend, useStandIn } from "./support/suite";

const MESSAGE: EmailParams = {
  to: inbox("send"),
  subject: "Welcome",
  text: "Your account is ready.",
};
const FROM = `Suite <${SENDER}>`;
const IN_ONE_HOUR = new Date(Date.now() + 60 * 60 * 1000);

describe("Send", () => {
  useResend();

  it("queues a message and returns Resend's ID", async () => {
    const result = await Send(MESSAGE);

    assert.equal(result.success, true, result.error?.message);
    assert.equal(result.status, "queued");
    assert.equal(result.provider, "resend");
    assert.ok(result.messageId);
  });

  it("reports a message with a send time as scheduled", async () => {
    const result = await Send({
      ...MESSAGE,
      schedule: { sendAt: IN_ONE_HOUR },
    });

    assert.equal(result.success, true, result.error?.message);
    assert.equal(result.status, "scheduled");
  });

  it("sends attachments from a buffer, a base64 string, a file and a URL", async () => {
    const folder = await mkdtemp(join(tmpdir(), "resend-"));
    const path = join(folder, "file.txt");
    await writeFile(path, "from a file");
    const attachments: Attachment[] = [
      { filename: "buffer.txt", content: Buffer.from("from a buffer") },
      { filename: "base64.txt", content: "SGVsbG8h", encoding: "base64" },
      { filename: "file.txt", path },
      {
        filename: "invoice.pdf",
        url: "https://resend.com/static/sample/invoice.pdf",
      },
    ];

    const result = await Send({ ...MESSAGE, attachments });
    await rm(folder, { recursive: true });

    assert.equal(result.success, true, result.error?.message);
  });

  it("answers a repeated key with the first message's ID", async () => {
    const message = {
      ...MESSAGE,
      providerOptions: { idempotencyKey: `suite/${Date.now()}` },
    };

    const first = await Send(message);
    const second = await Send(message);

    assert.equal(first.success, true, first.error?.message);
    assert.equal(second.messageId, first.messageId);
  });

  it("returns Resend's refusal of an invalid message, as not retryable", async () => {
    const result = await Send({ ...MESSAGE, to: "not-an-address" });

    assert.equal(result.success, false);
    assert.equal(result.status, "failed");
    assert.equal(result.error?.code, "validation_error");
    assert.equal(result.error.retryable, false);
  });
});

const sentBody = async (params: Partial<EmailParams>) => {
  const result = await Send({ ...MESSAGE, ...params });
  assert.equal(result.success, true, result.error?.message);
  return standIn().requests[0]?.body;
};

describe("Send on the wire", () => {
  useStandIn();

  it("maps every field Resend has", async () => {
    const body = await sentBody({
      from: { email: "billing@resend.dev", name: 'Acme, "Inc."' },
      to: [inbox("a"), { email: inbox("b"), name: "Zoé" }],
      cc: inbox("cc"),
      bcc: [inbox("bcc")],
      replyTo: [inbox("r1"), inbox("r2")],
      html: "<p>Ready</p>",
      inReplyTo: "<first@resend.dev>",
      references: ["<first@resend.dev>", "<second@resend.dev>"],
      priority: "high",
      tags: ["receipt", "receipt", "eu"],
      metadata: { orderId: "42" },
      schedule: { sendAt: "2026-12-24T08:45:00+02:00", timezone: "Asia/Tokyo" },
    });

    assert.deepEqual(body, {
      from: '"Acme, \\"Inc.\\"" <billing@resend.dev>',
      to: [inbox("a"), `Zoé <${inbox("b")}>`],
      cc: [inbox("cc")],
      bcc: [inbox("bcc")],
      reply_to: [inbox("r1"), inbox("r2")],
      subject: "Welcome",
      html: "<p>Ready</p>",
      text: "Your account is ready.",
      headers: {
        "X-Priority": "1",
        Importance: "high",
        "In-Reply-To": "<first@resend.dev>",
        References: "<first@resend.dev> <second@resend.dev>",
      },
      tags: [
        { name: "receipt", value: "true" },
        { name: "eu", value: "true" },
        { name: "orderId", value: "42" },
      ],
      scheduled_at: "2026-12-24T06:45:00.000Z",
    });
  });

  it("sends only what the message holds", async () => {
    assert.deepEqual(await sentBody({ priority: "normal", tags: [] }), {
      from: FROM,
      to: [inbox("send")],
      subject: "Welcome",
      text: "Your account is ready.",
    });
  });

  it("takes a leap day whose UTC date is the next one", async () => {
    await sentBody({ schedule: { sendAt: "2024-02-29T23:30:00-05:00" } });

    assert.equal(standIn().emails[0]?.scheduled_at, "2024-03-01T04:30:00.000Z");
  });

  it("sends a caller's idempotency key as it is, and a new one for each message without", async () => {
    await Send({ ...MESSAGE, providerOptions: { idempotencyKey: "order/42" } });
    await Send(MESSAGE);
    await Send(MESSAGE);

    const keys = standIn().requests.map(
      ({ headers }) => headers["idempotency-key"],
    );
    assert.equal(keys[0], "order/42");
    assert.equal(new Set(keys).size, 3);
    assert.equal(standIn().emails.length, 3);
  });

  it("reports a key reused for another message, and sends nothing", async () => {
    const providerOptions = { idempotencyKey: "order/42" };
    await Send({ ...MESSAGE, providerOptions });

    const result = await Send({
      ...MESSAGE,
      subject: "Other",
      providerOptions,
    });

    assert.equal(result.error?.code, "invalid_idempotent_request");
    assert.equal(result.error.retryable, false);
    assert.equal(standIn().emails.length, 1);
  });

  it("sends a message that asks for tracking, which the domain decides", async () => {
    const body = await sentBody({ tracking: { opens: true, clicks: true } });

    assert.equal(JSON.stringify(body).includes("track"), false);
  });
});

describe("Send attachments on the wire", () => {
  useStandIn();

  it("encodes each kind of attachment, and names an inline image by its content ID", async () => {
    const folder = await mkdtemp(join(tmpdir(), "resend-"));
    const path = join(folder, "bytes.bin");
    await writeFile(path, Buffer.from([0, 255, 128]));

    const body = await sentBody({
      attachments: [
        {
          filename: "logo.png",
          contentType: "image/png",
          content: Buffer.from([255, 0]),
          cid: "logo",
          inline: true,
        },
        { filename: "a.txt", content: "SGVsbG8h", encoding: "base64" },
        { filename: "bytes.bin", path },
        { filename: "b.pdf", url: "https://files.invalid/b.pdf" },
      ],
    });
    await rm(folder, { recursive: true });

    assert.deepEqual(body, {
      from: FROM,
      to: [inbox("send")],
      subject: "Welcome",
      text: "Your account is ready.",
      attachments: [
        {
          filename: "logo.png",
          content_type: "image/png",
          content_id: "logo",
          content: "/wA=",
        },
        { filename: "a.txt", content: "SGVsbG8h" },
        { filename: "bytes.bin", content: "AP+A" },
        { filename: "b.pdf", path: "https://files.invalid/b.pdf" },
      ],
    });
  });

  it("reads an attachment from the source it holds, not from one left undefined", async () => {
    const content = Buffer.from("a");

    const body = await sentBody({
      attachments: [
        { filename: "encoding.txt", content, encoding: undefined },
        { filename: "url.txt", content, url: undefined },
        { filename: "path.txt", content, path: undefined },
      ],
    });

    assert.deepEqual(body, {
      from: FROM,
      to: [inbox("send")],
      subject: "Welcome",
      text: "Your account is ready.",
      attachments: [
        { filename: "encoding.txt", content: "YQ==" },
        { filename: "url.txt", content: "YQ==" },
        { filename: "path.txt", content: "YQ==" },
      ],
    });
  });
});

describe("Send refuses what Resend cannot honour", () => {
  useStandIn();

  const refused: [string, Partial<EmailParams>, string][] = [
    ["a request not to track", { tracking: { disabled: true } }, "tracking"],
    ["untracked clicks", { tracking: { clicks: false } }, "tracking"],
    [
      "a tracking domain",
      { tracking: { trackingDomain: "t.acme.dev" } },
      "tracking",
    ],
    ["a Message-ID", { messageId: "<own@acme.dev>" }, "messageId"],
    [
      "a tag and a metadata key of one name",
      { tags: ["plan"], metadata: { plan: "pro" } },
      "metadata",
    ],
    [
      "an inline image without a cid",
      {
        attachments: [
          { filename: "a.png", content: Buffer.from("a"), inline: true },
        ],
      },
      "attachments",
    ],
    [
      "an unreadable file",
      { attachments: [{ filename: "a.txt", path: "/nowhere/a.txt" }] },
      "attachments",
    ],
    [
      "an unknown provider option",
      { providerOptions: { topicId: "news" } },
      "providerOptions.topicId",
    ],
    [
      "an idempotency key that cannot be a header",
      { providerOptions: { idempotencyKey: "clé\n" } },
      "providerOptions.idempotencyKey",
    ],
    [
      "a send time without an offset",
      { schedule: { sendAt: "2027-04-05T08:45:00", timezone: "Europe/Paris" } },
      "schedule.sendAt",
    ],
    [
      "a send time in words",
      { schedule: { sendAt: "in 1 hour" } },
      "schedule.sendAt",
    ],
    [
      "a day the calendar does not have",
      { schedule: { sendAt: "2027-02-29T08:45:00Z" } },
      "schedule.sendAt",
    ],
    [
      "an invalid date",
      { schedule: { sendAt: new Date("never") } },
      "schedule.sendAt",
    ],
  ];
  for (const [name, params, field] of refused) {
    it(`${name}, naming the field, before any request`, async () => {
      const result = await Send({ ...MESSAGE, ...params });

      assert.equal(result.success, false);
      assert.equal(result.status, "failed");
      assert.equal(result.error?.field, field);
      assert.equal(result.error.retryable, false);
      assert.equal(standIn().requests.length, 0);
    });
  }
});

describe("Send checks each address", () => {
  useStandIn();

  const refused: [string, Partial<EmailParams>, string][] = [
    [
      "a line break in a display name",
      { to: { email: inbox("a"), name: "Ann\r\nBcc: b@resend.dev" } },
      "to",
    ],
    [
      "a line break in the name of a sender given as a string",
      { from: `Ann\nB <${SENDER}>` },
      "from",
    ],
    [
      "two addresses in one string",
      { cc: `${inbox("a")}, ${inbox("b")}` },
      "cc",
    ],
    [
      "two named addresses in one string",
      { bcc: `Ann <${inbox("a")}>, Bob <${inbox("b")}>` },
      "bcc",
    ],
    [
      "two addresses in the email of an object",
      { replyTo: [{ email: `${inbox("a")};${inbox("b")}` }] },
      "replyTo",
    ],
    [
      "an address that closes its own brackets",
      { to: { email: `${inbox("a")}>, <${inbox("b")}`, name: "Ann" } },
      "to",
    ],
  ];
  for (const [name, params, field] of refused) {
    it(`refuses ${name}, before any request`, async () => {
      const result = await Send({ ...MESSAGE, ...params });

      assert.equal(result.error?.code, "INVALID_ADDRESS");
      assert.equal(result.error.field, field);
      assert.equal(result.error.retryable, false);
      assert.equal(standIn().requests.length, 0);
    });
  }

  it("takes a string in the form Name <address>, as Resend does", async () => {
    const to = [
      `Ann Lee <${inbox("a")}>`,
      `"Lee, Ann; \\"Al\\"" <${inbox("b")}>`,
    ];

    const result = await Send({ ...MESSAGE, from: `Acme <${SENDER}>`, to });

    assert.equal(result.success, true, result.error?.message);
    assert.deepEqual(standIn().emails[0]?.to, to);
  });

  it("refuses the message at fault in a batch, and sends the others", async () => {
    const { responses } = await SendBatch({
      messages: [{ ...MESSAGE, to: `${inbox("a")},${inbox("b")}` }, MESSAGE],
    });

    assert.equal(responses[0]?.error?.code, "INVALID_ADDRESS");
    assert.equal(responses[1]?.success, true);
    assert.equal(standIn().emails.length, 1);
  });
});

describe("Send and the module's config", () => {
  useStandIn();

  it("refuses a message without a sender", async () => {
    reconfigure({ defaultSender: undefined });

    const result = await Send(MESSAGE);

    assert.equal(result.error?.code, "MISSING_SENDER");
    assert.equal(standIn().requests.length, 0);
  });

  it("keeps only the recipients the whitelist allows", async () => {
    reconfigure({ emailWhitelist: ["\\+ok@resend\\.dev$"] });

    await Send({
      ...MESSAGE,
      to: [inbox("ok"), inbox("no")],
      cc: inbox("no"),
      bcc: inbox("ok"),
    });

    assert.deepEqual(standIn().emails, [
      {
        from: FROM,
        to: [inbox("ok")],
        bcc: [inbox("ok")],
        subject: "Welcome",
        text: "Your account is ready.",
      },
    ]);
  });

  it("tests the whitelist on the address of an entry, not on its name", async () => {
    reconfigure({ emailWhitelist: ["^delivered\\+ok@resend\\.dev"] });
    const named = `Ann <${inbox("ok")}>`;

    const misnamed = await Send({
      ...MESSAGE,
      to: `${inbox("ok")} <${inbox("no")}>`,
    });
    const requests = standIn().requests.length;
    await Send({ ...MESSAGE, to: named });

    assert.deepEqual([misnamed.success, misnamed.messageId], [true, undefined]);
    assert.equal(requests, 0);
    assert.deepEqual(standIn().emails[0]?.to, [named]);
  });

  it("skips a message whose recipients are all filtered, without an ID", async () => {
    reconfigure({ emailWhitelist: ["@acme\\.dev$"] });

    const result = await Send(MESSAGE);

    assert.equal(result.success, true);
    assert.equal(result.messageId, undefined);
    assert.equal(standIn().requests.length, 0);
  });

  it("takes an API key that a secret file ends with a line break", async () => {
    reconfigure({ apiKey: `${STAND_IN_API_KEY}\n` });

    const result = await Send(MESSAGE);

    assert.equal(result.success, true, result.error?.message);
  });

  it("does not repeat an API key it refuses", () => {
    assert.throws(
      () => reconfigure({ apiKey: "re_two\nlines" }),
      ({ message }: Error) => !message.includes("re_two"),
    );
  });

  it("leaves an empty recipient list for Resend to refuse", async () => {
    const result = await Send({ ...MESSAGE, to: [] });

    assert.equal(result.error?.code, "missing_required_field");
  });

  const invalidConfigs = [
    { apiKey: "" },
    { apiKey: "  " },
    { apiKey: "re_two\nlines" },
    { apiKey: "re_cl€" },
    { requestTimeoutMs: 0 },
    { requestTimeoutMs: 2 ** 31 },
    { baseUrl: "resend" },
    { baseUrl: "localhost:3000" },
    { emailWhitelist: ["("] },
  ];
  for (const config of invalidConfigs) {
    it(`refuses to start with ${JSON.stringify(config)}`, () => {
      assert.throws(() => reconfigure(config));
    });
  }
});

describe("GetCapabilities", () => {
  it("claims what the module does, and not the tracking Resend sets per domain", async () => {
    assert.deepEqual(await GetCapabilities(), {
      name: "resend",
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
    });
  });
});
