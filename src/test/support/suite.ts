import type { ResendConfig } from "../../index";
import { STAND_IN_API_KEY, StandIn } from "../stand-in/server";
import { configure } from "../../implementations/email/config";
import { LIVE_API_KEY, SENDER } from "./target";

let running: StandIn | undefined;

export function standIn(): StandIn {
  if (!running) {
    throw new Error("This suite does not run on the stand-in");
  }
  return running;
}

export function reconfigure(overrides: Partial<ResendConfig> = {}): void {
  configure({
    apiKey: STAND_IN_API_KEY,
    baseUrl: standIn().url,
    defaultSender: { email: SENDER, name: "Suite" },
    ...overrides,
  });
}

export function useStandIn(): void {
  before(async function () {
    if (LIVE_API_KEY) {
      this.skip();
    }
    running = await StandIn.start();
  });
  beforeEach(() => {
    standIn().reset();
    reconfigure();
  });
  after(async () => {
    await running?.stop();
    running = undefined;
  });
}

export function useResend(): void {
  if (!LIVE_API_KEY) {
    useStandIn();
    return;
  }
  const apiKey = LIVE_API_KEY;
  beforeEach(() => {
    configure({ apiKey, defaultSender: { email: SENDER, name: "Suite" } });
  });
}
