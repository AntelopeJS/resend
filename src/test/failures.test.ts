import assert from "node:assert/strict";
import { type EmailParams, Send, SendBatch } from "@antelopejs/interface-email";

import { inbox } from "./support/target";
import { ANSWERS, type Answer } from "./stand-in/answers";
import { StandIn } from "./stand-in/server";
import { reconfigure, standIn, useStandIn } from "./support/suite";

const MESSAGE: EmailParams = {
  to: inbox("failure"),
  subject: "Welcome",
  text: "Hello",
};
const KEYED = { ...MESSAGE, providerOptions: { idempotencyKey: "order/42" } };
const SHORT_MS = 300;

async function timed<T>(run: () => Promise<T>): Promise<[T, number]> {
  const startedAt = performance.now();
  const result = await run();
  return [result, performance.now() - startedAt];
}

function rateLimited(retryAfter: string): Answer {
  return { ...ANSWERS.rateLimited, headers: { "retry-after": retryAfter } };
}

describe("A refused request", () => {
  useStandIn();

  it("reports an invalid API key without a retry", async () => {
    reconfigure({ apiKey: "re_wrong" });

    const result = await Send(MESSAGE);

    assert.deepEqual(result.error, {
      code: "validation_error",
      message: "API key is invalid",
      retryable: false,
    });
    assert.equal(standIn().requests.length, 1);
  });

  it("reports a spent quota without a retry", async () => {
    standIn().outage = { createsEmails: false, then: ANSWERS.dailyQuota };

    const result = await Send(MESSAGE);

    assert.equal(result.error?.code, "daily_quota_exceeded");
    assert.equal(result.error.retryable, false);
    assert.equal(standIn().requests.length, 1);
  });

  it("keeps the status of a refusal that is not JSON", async () => {
    standIn().outage = {
      createsEmails: false,
      then: { status: 413, body: "<html>too large</html>" },
    };

    const result = await Send(MESSAGE);

    assert.equal(result.error?.code, "HTTP_413");
    assert.equal(result.status, "failed");
  });
});

describe("Rate limiting", () => {
  useStandIn();

  it("waits as long as Resend asks, then sends once", async () => {
    standIn().faults.push({ createsEmails: false, then: rateLimited("1") });

    const [result, elapsed] = await timed(() => Send(MESSAGE));

    assert.equal(result.success, true);
    assert.ok(elapsed >= 990, `waited ${elapsed} ms`);
    assert.equal(standIn().emails.length, 1);
  });

  it("sends every message of a batch that exceeds the rate", async () => {
    standIn().requestsPerSecond = 2;
    const attachments = [{ filename: "a.txt", content: Buffer.from("a") }];

    const result = await SendBatch({
      messages: Array.from({ length: 5 }, () => ({ ...MESSAGE, attachments })),
    });

    assert.equal(result.successful, 5);
    assert.equal(standIn().emails.length, 5);
    assert.ok(standIn().requests.length > 5);
  });

  it("gives up at once, as retryable, when the wait exceeds the time left", async () => {
    standIn().outage = { createsEmails: false, then: rateLimited("60") };

    const [result, elapsed] = await timed(() => Send(MESSAGE));

    assert.equal(result.error?.code, "rate_limit_exceeded");
    assert.equal(result.error.retryable, true);
    assert.equal(result.status, "failed");
    assert.ok(elapsed < 1000, `took ${elapsed} ms`);
  });

  it("does not hammer Resend when it asks for no wait", async () => {
    reconfigure({ requestTimeoutMs: 1500 });
    standIn().outage = { createsEmails: false, then: rateLimited("0") };

    await Send(MESSAGE);

    assert.equal(standIn().requests.length, 2);
  });
});

describe("An unknown outcome", () => {
  useStandIn();

  for (const then of ["drop", ANSWERS.serverError] as const) {
    const name = then === "drop" ? "the connection dropped" : "a 500 came back";
    it(`repeats the request under one key when ${name} after the email was created`, async () => {
      standIn().faults.push({ createsEmails: true, then });

      const result = await Send(MESSAGE);

      assert.equal(result.success, true, result.error?.message);
      assert.equal(standIn().requests.length, 2);
      assert.equal(standIn().emails.length, 1);
    });
  }

  it("stops after three attempts, and hands over the key instead of calling it retryable", async () => {
    standIn().outage = { createsEmails: true, then: ANSWERS.unavailable };

    const result = await Send(MESSAGE);

    const keys = standIn().requests.map(
      ({ headers }) => headers["idempotency-key"],
    );
    assert.equal(keys.length, 3);
    assert.equal(new Set(keys).size, 1);
    assert.equal(standIn().emails.length, 1);
    assert.equal(result.success, false);
    assert.equal(result.status, "unknown");
    assert.equal(result.error?.code, "UNKNOWN_OUTCOME");
    assert.equal(result.error.retryable, false);
    assert.ok(result.error.message.includes(String(keys[0])));
  });

  it("quotes Resend's sentence without a second full stop", async () => {
    reconfigure({ requestTimeoutMs: SHORT_MS });
    standIn().outage = { createsEmails: true, then: ANSWERS.serverError };

    const result = await Send(MESSAGE);

    assert.match(result.error?.message ?? "", /occurred\. Resend may/);
  });

  it("is retryable when the caller's own key makes the same call safe", async () => {
    reconfigure({ requestTimeoutMs: SHORT_MS });
    standIn().faults.push({ createsEmails: true, then: "hang" });

    const first = await Send(KEYED);
    const second = await Send(KEYED);

    assert.equal(first.status, "unknown");
    assert.equal(first.error?.retryable, true);
    assert.equal(second.success, true);
    assert.equal(standIn().emails.length, 1);
  });

  it("stays unknown when a later attempt is refused", async () => {
    standIn().faults.push(
      { createsEmails: true, then: "drop" },
      { createsEmails: false, then: ANSWERS.dailyQuota },
    );

    const result = await Send(MESSAGE);

    assert.equal(result.status, "unknown");
  });

  it("waits for a running request that holds the same key", async () => {
    await Send(KEYED);
    const [{ body }] = standIn().requests;
    const held = standIn().holdKey("/emails", "order/42", body);
    setTimeout(() => held.release(), SHORT_MS);

    const result = await Send(KEYED);

    assert.equal(result.success, true, result.error?.message);
  });

  it("tells a batch caller the key that repeats the whole batch safely", async () => {
    reconfigure({ requestTimeoutMs: SHORT_MS });
    standIn().faults.push({ createsEmails: true, then: "hang" });

    const batch = { messages: [MESSAGE, MESSAGE] };
    const { responses } = await SendBatch(batch);
    const key = /idempotencyKey "([^"]+)"/.exec(
      responses[1].error?.message ?? "",
    )?.[1];
    const retried = await SendBatch({
      ...batch,
      defaults: { providerOptions: { idempotencyKey: key } },
    });

    assert.deepEqual(
      responses.map(({ status }) => status),
      ["unknown", "unknown"],
    );
    assert.equal(retried.successful, 2);
    assert.equal(standIn().emails.length, 2);
  });
});

describe("An API that is slow or down", () => {
  useStandIn();

  it("ends a request that never answers at requestTimeoutMs", async () => {
    reconfigure({ requestTimeoutMs: SHORT_MS });
    standIn().outage = { createsEmails: false, then: "hang" };

    const [result, elapsed] = await timed(() => Send(MESSAGE));

    assert.equal(result.status, "unknown");
    assert.ok(elapsed >= SHORT_MS - 10, `took ${elapsed} ms`);
    assert.ok(elapsed < SHORT_MS + 700, `took ${elapsed} ms`);
  });

  it("ends a batch in requestTimeoutMs per round of four requests", async () => {
    reconfigure({ requestTimeoutMs: SHORT_MS });
    standIn().outage = { createsEmails: false, then: "hang" };
    const attachments = [{ filename: "a.txt", content: Buffer.from("a") }];

    const [result, elapsed] = await timed(() =>
      SendBatch({
        messages: Array.from({ length: 8 }, () => ({
          ...MESSAGE,
          attachments,
        })),
      }),
    );

    assert.equal(result.failed, 8);
    assert.ok(elapsed < 2 * SHORT_MS + 700, `took ${elapsed} ms`);
  });

  it("reports an API it cannot reach as not sent, and retryable", async () => {
    const closed = await StandIn.start();
    const baseUrl = closed.url;
    await closed.stop();
    reconfigure({ baseUrl, requestTimeoutMs: 500 });

    const result = await Send(MESSAGE);

    assert.equal(result.status, "failed");
    assert.equal(result.error?.code, "CONNECTION_FAILED");
    assert.equal(result.error.retryable, true);
    assert.match(result.error.message, /ECONNREFUSED/);
  });
});

describe("Connections", () => {
  useStandIn();

  const connections = (): number =>
    new Set(standIn().requests.map(({ connection }) => connection)).size;

  it("reuses its connections when messages follow one another", async () => {
    standIn().requestsPerSecond = 1000;
    for (let count = 0; count < 20; count += 1) {
      await Send(MESSAGE);
    }

    assert.equal(standIn().requests.length, 20);
    assert.ok(connections() <= 2, `opened ${connections()} connections`);
  });

  it("sends a batch of single messages four at a time on reused connections", async () => {
    standIn().requestsPerSecond = 1000;
    standIn().latencyMs = 5;
    const attachments = [{ filename: "a.txt", content: Buffer.from("a") }];

    await SendBatch({
      messages: Array.from({ length: 40 }, () => ({ ...MESSAGE, attachments })),
    });

    assert.equal(standIn().requests.length, 40);
    assert.equal(standIn().maxInFlight, 4);
    assert.ok(connections() <= 8, `opened ${connections()} connections`);
  });
});
