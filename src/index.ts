import * as email from "@antelopejs/interface-email";
import { ImplementInterface } from "@antelopejs/interface-core";

import { type ResendConfig, configure } from "./implementations/email/config";

export type { ResendConfig } from "./implementations/email/config";

export async function construct(config: ResendConfig): Promise<void> {
  configure(config);

  void ImplementInterface(
    email,
    await import("./implementations/email/index.js"),
  );
}

export function destroy(): void {}

export function start(): void {}

export function stop(): void {}
