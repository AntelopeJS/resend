const KEY_VARIABLE = "RESEND_TEST_API_KEY";
const FROM_VARIABLE = "RESEND_TEST_FROM";
const TEMPLATE_VARIABLE = "RESEND_TEST_TEMPLATE";

const RESEND_SENDER = "onboarding@resend.dev";
const STAND_IN_TEMPLATE = "order-confirmation";

export const LIVE_API_KEY = process.env[KEY_VARIABLE];
export const SENDER = process.env[FROM_VARIABLE] ?? RESEND_SENDER;
export const TEMPLATE_ID = LIVE_API_KEY
  ? process.env[TEMPLATE_VARIABLE]
  : STAND_IN_TEMPLATE;

export function inbox(label: string): string {
  return `delivered+${label}@resend.dev`;
}
