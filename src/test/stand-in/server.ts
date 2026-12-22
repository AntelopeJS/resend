import type { Socket } from "node:net";
import { randomUUID } from "node:crypto";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import type { JsonObject } from "@antelopejs/interface-email";
import {
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
  createServer,
} from "node:http";

import { checkEmail } from "./validation";
import { type Payload, isPayload, isText } from "./json";
import { ANSWERS, type Answer, type ErrorAnswer, errorAnswer } from "./answers";

const RATE_WINDOW_MS = 1000;
const DEFAULT_REQUESTS_PER_SECOND = 10;
const MAX_KEY_LENGTH = 256;
const MAX_BATCH = 100;

export const STAND_IN_API_KEY = "re_stand_in";

export interface Fault {
  createsEmails: boolean;
  then: Answer | "drop" | "hang";
}

export interface ReceivedRequest {
  path: string;
  headers: IncomingHttpHeaders;
  body: Payload;
  connection: number;
}

interface StoredAnswer {
  request: string;
  answer: Answer | undefined;
}

export class StandIn {
  readonly requests: ReceivedRequest[] = [];
  readonly emails: JsonObject[] = [];
  readonly faults: Fault[] = [];
  outage: Fault | undefined;
  requestsPerSecond = DEFAULT_REQUESTS_PER_SECOND;
  latencyMs = 0;
  connections = 0;
  inFlight = 0;
  maxInFlight = 0;

  private readonly answers = new Map<string, StoredAnswer>();
  private readonly sockets = new Map<Socket, number>();
  private windowStart = 0;
  private windowCount = 0;
  private readonly server = createServer((request, response) => {
    void this.handle(request, response);
  }).on("connection", (socket: Socket) => {
    this.connections += 1;
    this.sockets.set(socket, this.connections);
    socket.on("close", () => this.sockets.delete(socket));
  });

  static async start(): Promise<StandIn> {
    const standIn = new StandIn();
    await new Promise<void>((resolve) => {
      standIn.server.listen(0, "127.0.0.1", resolve);
    });
    return standIn;
  }

  get url(): string {
    const address = this.server.address();
    if (address === null || isText(address)) {
      throw new Error("The stand-in is not listening");
    }
    return `http://127.0.0.1:${address.port}`;
  }

  reset(): void {
    this.requests.length = 0;
    this.emails.length = 0;
    this.faults.length = 0;
    this.outage = undefined;
    this.requestsPerSecond = DEFAULT_REQUESTS_PER_SECOND;
    this.latencyMs = 0;
    this.maxInFlight = 0;
    this.windowStart = 0;
    this.answers.clear();
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => {
      this.server.close(resolve);
    });
  }

  private async handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    response.on("close", () => {
      this.inFlight -= 1;
    });
    const parsed: unknown = JSON.parse((await text(request)) || "{}");
    const body = isPayload(parsed) ? parsed : {};
    const path = request.url ?? "/";
    this.requests.push({
      path,
      headers: request.headers,
      body,
      connection: this.sockets.get(request.socket) ?? 0,
    });
    if (this.latencyMs > 0) {
      await sleep(this.latencyMs);
    }

    const fault = this.faults.shift() ?? this.outage;
    const answer =
      fault?.createsEmails === false
        ? undefined
        : this.answer(request, path, body);
    const outcome = fault?.then ?? answer;
    if (outcome === "drop") {
      request.socket.destroy();
    } else if (outcome && outcome !== "hang") {
      const isRaw = isText(outcome.body);
      response.writeHead(outcome.status, {
        "content-type": isRaw ? "text/plain" : "application/json",
        ...this.rateHeaders(),
        ...outcome.headers,
      });
      response.end(isRaw ? outcome.body : JSON.stringify(outcome.body));
    }
  }

  private rateHeaders() {
    return {
      "ratelimit-limit": String(this.requestsPerSecond),
      "ratelimit-remaining": String(
        Math.max(0, this.requestsPerSecond - this.windowCount),
      ),
      "ratelimit-reset": "1",
    };
  }

  private isOverRate(): boolean {
    const now = Date.now();
    if (now - this.windowStart >= RATE_WINDOW_MS) {
      this.windowStart = now;
      this.windowCount = 0;
    }
    this.windowCount += 1;
    return this.windowCount > this.requestsPerSecond;
  }

  private answer(
    { method, headers }: IncomingMessage,
    path: string,
    body: Payload,
  ): Answer {
    if (!headers["user-agent"]) {
      return ANSWERS.missingUserAgent;
    }
    if (!headers.authorization) {
      return ANSWERS.missingApiKey;
    }
    if (headers.authorization !== `Bearer ${STAND_IN_API_KEY}`) {
      return ANSWERS.invalidApiKey;
    }
    if (this.isOverRate()) {
      return { ...ANSWERS.rateLimited, headers: { "retry-after": "1" } };
    }
    if (path !== "/emails" && path !== "/emails/batch") {
      return ANSWERS.notFound;
    }
    if (method !== "POST") {
      return ANSWERS.notAllowed;
    }
    const key = headers["idempotency-key"];
    return isText(key)
      ? this.answerOnce(key, path, headers, body)
      : this.create(path, headers, body);
  }

  private answerOnce(
    key: string,
    path: string,
    headers: IncomingHttpHeaders,
    body: Payload,
  ): Answer {
    if (key.length === 0 || key.length > MAX_KEY_LENGTH) {
      return ANSWERS.invalidKeyLength;
    }
    const scope = `${path} ${key}`;
    const request = JSON.stringify(body);
    const stored = this.answers.get(scope);
    if (stored) {
      return stored.request === request
        ? (stored.answer ?? ANSWERS.keyInProgress)
        : ANSWERS.keyReused;
    }
    const answer = this.create(path, headers, body);
    if (answer.status === 200) {
      this.answers.set(scope, { request, answer });
    }
    return answer;
  }

  holdKey(path: string, key: string, body: Payload) {
    const scope = `${path} ${key}`;
    this.answers.set(scope, {
      request: JSON.stringify(body),
      answer: undefined,
    });
    return { release: () => this.answers.delete(scope) };
  }

  private create(
    path: string,
    headers: IncomingHttpHeaders,
    body: Payload,
  ): Answer {
    if (path === "/emails/batch") {
      return this.createBatch(
        body,
        headers["x-batch-validation"] === "permissive",
      );
    }
    if (Array.isArray(body)) {
      return errorAnswer(422, "validation_error", "The body is not an email.");
    }
    return (
      checkEmail(body, Date.now()) ?? { status: 200, body: this.store(body) }
    );
  }

  private createBatch(body: Payload, isPermissive: boolean): Answer {
    if (!Array.isArray(body) || body.length === 0 || body.length > MAX_BATCH) {
      return errorAnswer(
        422,
        "validation_error",
        `A batch takes 1 to ${MAX_BATCH} emails.`,
      );
    }
    const valid: JsonObject[] = [];
    const errors: { index: number; message: string }[] = [];
    for (const [index, email] of body.entries()) {
      const refusal = this.checkBatchEmail(email);
      if (!refusal) {
        valid.push(email);
      } else if (isPermissive) {
        errors.push({ index, message: refusal.body.message });
      } else {
        return refusal;
      }
    }
    const data = valid.map((email) => this.store(email));
    return { status: 200, body: isPermissive ? { data, errors } : { data } };
  }

  private checkBatchEmail(email: JsonObject): ErrorAnswer | undefined {
    return email.attachments === undefined
      ? checkEmail(email, Date.now())
      : errorAnswer(
          422,
          "validation_error",
          "The `attachments` field is not supported in a batch.",
        );
  }

  private store(email: JsonObject) {
    this.emails.push(email);
    return { id: randomUUID() };
  }
}
