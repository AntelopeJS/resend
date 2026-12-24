import { Resend } from "resend";
import { promisify } from "node:util";
import { cpus, release } from "node:os";
import { execFile } from "node:child_process";
import { ImplementInterface } from "@antelopejs/interface-core";
import * as emailInterface from "@antelopejs/interface-email";

import { post } from "../src/implementations/email/api";
import { STAND_IN_API_KEY, StandIn } from "../src/test/stand-in/server";
import { configure } from "../src/implementations/email/config";
import { isCreatedEmail } from "../src/implementations/email/send";
import * as implementation from "../src/implementations/email/index";

const ROUNDS = 5;
const SEQUENTIAL_SENDS = 500;
const COLD_STARTS = 10;
const SINGLE_SENDS = 40;
const BATCH_MESSAGES = 200;
const UNLIMITED = 1_000_000;

const EMAIL = {
  from: "onboarding@resend.dev",
  to: ["delivered+bench@resend.dev"],
  subject: "Benchmark",
  html: "<p>Hello</p>",
};

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function print(line = ""): void {
  process.stdout.write(`${line}\n`);
}

function printTable(
  title: string,
  head: string[],
  rows: (number | string)[][],
): void {
  print(`### ${title}`);
  print();
  for (const row of [head, head.map(() => "---"), ...rows]) {
    print(`| ${row.join(" | ")} |`);
  }
  print();
}

async function timed(run: () => Promise<void>): Promise<number> {
  const startedAt = performance.now();
  await run();
  return performance.now() - startedAt;
}

function useStandIn(standIn: StandIn): void {
  configure({
    apiKey: STAND_IN_API_KEY,
    baseUrl: standIn.url,
    defaultSender: EMAIL.from,
  });
}

let sent = 0;

async function sendWithFetch(headers?: Record<string, string>): Promise<void> {
  sent += 1;
  const outcome = await post(
    {
      path: "/emails",
      body: EMAIL,
      idempotencyKey: `bench/${sent}`,
      headers,
    },
    isCreatedEmail,
  );
  if (outcome.kind !== "accepted") {
    throw new Error(outcome.error.message);
  }
}

interface Client {
  name: string;
  standIn: StandIn;
  run: () => Promise<void>;
  times: number[];
  connections: number;
}

async function compareClients(): Promise<void> {
  const sdkTarget = await StandIn.start();
  const sdk = new Resend(STAND_IN_API_KEY, { baseUrl: sdkTarget.url });
  const sendWithSdk = async (): Promise<void> => {
    sent += 1;
    const { error } = await sdk.emails.send(EMAIL, {
      idempotencyKey: `bench/${sent}`,
    });
    if (error) {
      throw new Error(error.message);
    }
  };
  const clients: Client[] = [
    {
      name: "module (plain fetch)",
      standIn: await StandIn.start(),
      run: () => sendWithFetch(),
    },
    { name: "resend SDK", standIn: sdkTarget, run: sendWithSdk },
    {
      name: "module, new connection each time",
      standIn: await StandIn.start(),
      run: () => sendWithFetch({ Connection: "close" }),
    },
  ].map((client) => ({ ...client, times: [], connections: 0 }));

  for (let round = 0; round <= ROUNDS; round += 1) {
    for (const client of clients) {
      const { standIn } = client;
      standIn.reset();
      standIn.requestsPerSecond = UNLIMITED;
      useStandIn(standIn);
      const before = standIn.connections;
      const elapsed = await timed(async () => {
        for (let count = 0; count < SEQUENTIAL_SENDS; count += 1) {
          await client.run();
        }
      });
      const isWarmUp = round === 0;
      if (isWarmUp) {
        client.connections = standIn.connections - before;
      } else {
        client.times.push(elapsed / SEQUENTIAL_SENDS);
      }
    }
  }
  await Promise.all(clients.map(({ standIn }) => standIn.stop()));
  printTable(
    `${SEQUENTIAL_SENDS} sends, one after another, no added latency`,
    ["client", "ms per send, median", "min to max", "connections"],
    clients.map(({ name, times, connections }) => [
      name,
      median(times).toFixed(3),
      `${Math.min(...times).toFixed(3)} to ${Math.max(...times).toFixed(3)}`,
      connections,
    ]),
  );
}

async function loadingTime(script: string): Promise<number> {
  const { stdout } = await promisify(execFile)(process.execPath, [
    "-e",
    `const before = performance.now(); ${script}; process.stdout.write(String(performance.now() - before));`,
  ]);
  return Number(stdout);
}

async function compareLoading(): Promise<void> {
  const times: number[] = [];
  for (let count = 0; count < COLD_STARTS; count += 1) {
    times.push(await loadingTime('require("resend")'));
  }
  printTable(
    "Loading the client in a new process",
    ["client", "ms, median"],
    [
      ["plain fetch", "0, built into Node.js"],
      ["resend SDK", median(times).toFixed(1)],
    ],
  );
}

async function sendMany(count: number, inFlight: number): Promise<void> {
  let left = count;
  const work = async (): Promise<void> => {
    while (left > 0) {
      left -= 1;
      await sendWithFetch();
    }
  };
  await Promise.all(Array.from({ length: inFlight }, work));
}

async function compareConcurrency(standIn: StandIn): Promise<void> {
  const rows: (number | string)[][] = [];
  for (const latencyMs of [100, 300, 600]) {
    for (const inFlight of [1, 2, 4, 8, 16]) {
      standIn.reset();
      standIn.latencyMs = latencyMs;
      const elapsed = await timed(() => sendMany(SINGLE_SENDS, inFlight));
      const limited = standIn.requests.length - SINGLE_SENDS;
      rows.push([latencyMs, inFlight, (elapsed / 1000).toFixed(1), limited]);
    }
  }
  printTable(
    `${SINGLE_SENDS} single sends at 10 requests per second`,
    ["API latency, ms", "in flight", "seconds", "429 answers"],
    rows,
  );
}

async function compareBatch(standIn: StandIn): Promise<void> {
  const message = {
    to: EMAIL.to,
    subject: EMAIL.subject,
    html: EMAIL.html,
  };
  const attachments = [{ filename: "a.txt", content: Buffer.from("a") }];
  const paths: [string, emailInterface.EmailParams][] = [
    ["native batch", message],
    ["one by one, as with attachments", { ...message, attachments }],
  ];
  const rows: (number | string)[][] = [];
  for (const [name, one] of paths) {
    standIn.reset();
    standIn.latencyMs = 100;
    const elapsed = await timed(async () => {
      const result = await emailInterface.SendBatch({
        messages: Array.from({ length: BATCH_MESSAGES }, () => one),
      });
      if (!result.success) {
        throw new Error("The batch failed");
      }
    });
    rows.push([name, standIn.requests.length, (elapsed / 1000).toFixed(1)]);
  }
  printTable(
    `SendBatch of ${BATCH_MESSAGES} messages, 100 ms latency, 10 requests per second`,
    ["path", "requests", "seconds"],
    rows,
  );
}

async function main(): Promise<void> {
  void ImplementInterface(emailInterface, implementation);
  const standIn = await StandIn.start();
  print(`${cpus()[0].model}, Linux ${release()}, Node.js ${process.version}`);
  print();
  await compareClients();
  await compareLoading();
  useStandIn(standIn);
  await compareConcurrency(standIn);
  await compareBatch(standIn);
  await standIn.stop();
}

void main();
