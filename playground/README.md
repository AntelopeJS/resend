# Playground

A local AntelopeJS project that sends one real email through `@antelopejs/resend` while you change it. `antelope.config.ts` loads two modules: `resend` from the parent folder, and `playground` from this folder.

## Run it

Set these variables, in the environment or in a `.env` file at the repository root. `.env.exemple` lists them:

| Variable         | Required | Meaning                                                                                                                          |
| ---------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `RESEND_API_KEY` | Yes      | A Resend API key                                                                                                                 |
| `RESEND_FROM`    | Yes      | The sender. Without a domain of your own, use `onboarding@resend.dev`, which may write to your own address and to test addresses |
| `TEST_EMAIL`     | No       | The recipient. Default `delivered+playground@resend.dev`, which Resend accepts and delivers nowhere                              |

Then run the project in watch mode from the repository root:

```bash
pnpm dev
```

`pnpm dev` runs `dotenv -- ajs project dev -w -p playground`. On start, the `playground` module calls `Send` with an HTML and a text body, and logs the message ID or the error. Without `RESEND_FROM`, it logs an error and sends nothing. Without `RESEND_API_KEY`, the `resend` module refuses to start and the project stops.

## Compatibility

<!-- antelopejs-docs-compat:start -->

| Package                       | Supported | Tested with |
| ----------------------------- | --------- | ----------- |
| `@antelopejs/interface-core`  | `~0.5.1`  | `0.5.5`     |
| `@antelopejs/interface-email` | `~0.2.2`  | `0.2.3`     |

<!-- antelopejs-docs-compat:end -->
