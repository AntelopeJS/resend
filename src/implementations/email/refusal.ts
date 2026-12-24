import type { EmailError } from "@antelopejs/interface-email";

export class Refusal extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "Refusal";
  }

  static unsupported(field: string, message: string): Refusal {
    return new Refusal("UNSUPPORTED_OPTION", message, field);
  }
}

export function toEmailError(cause: unknown): EmailError {
  if (cause instanceof Refusal) {
    return {
      code: cause.code,
      message: cause.message,
      field: cause.field,
      retryable: false,
    };
  }
  return {
    code: "SEND_FAILED",
    message: cause instanceof Error ? cause.message : String(cause),
    retryable: false,
  };
}
