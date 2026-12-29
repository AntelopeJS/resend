const RESEND_SENDER = "onboarding@resend.dev";
const STAND_IN_TEMPLATE = "order-confirmation";

export const LIVE_API_KEY = process.env.RESEND_TEST_API_KEY;
export const SENDER = process.env.RESEND_TEST_FROM ?? RESEND_SENDER;
export const TEMPLATE_ID = LIVE_API_KEY
  ? process.env.RESEND_TEST_TEMPLATE
  : STAND_IN_TEMPLATE;

export function inbox(label: string): string {
  return `delivered+${label}@resend.dev`;
}
