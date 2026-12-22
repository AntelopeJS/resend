<a href="https://github.com/AntelopeJS/antelopejs"><img data-illustration src="./.github/readme/strip.svg" width="100%" alt="PROVIDER · RESEND: part of AntelopeJS, hexagonal architecture beyond your own code. A glowing button reads Star AntelopeJS."></a>

<div align="center">

# `@antelopejs/resend`

<a href="https://www.npmjs.com/package/@antelopejs/resend"><img data-illustration alt="npm" src="https://img.shields.io/npm/v/@antelopejs/resend?style=for-the-badge&labelColor=000000&color=000000"></a> <a href="./LICENSE"><img data-illustration alt="License" src="https://img.shields.io/npm/l/@antelopejs/resend?style=for-the-badge&labelColor=000000&color=000000"></a> <a href="https://discord.gg/g4pFt6eXqu"><img data-illustration alt="Discord" src="https://img.shields.io/badge/Discord-18181B?logo=discord&style=for-the-badge&color=000000"></a> <a href="./docs"><img data-illustration alt="Documentation" src="https://img.shields.io/badge/Docs-18181B?style=for-the-badge&color=000000"></a> <a href="https://github.com/AntelopeJS/antelopejs"><img data-illustration alt="Star AntelopeJS" src="https://img.shields.io/github/stars/AntelopeJS/antelopejs?label=Star%20AntelopeJS&style=for-the-badge&labelColor=000000&color=000000&logo=github"></a>

**The Resend provider for AntelopeJS. It sends transactional email through the Resend HTTP API by implementing the email interface.**

[Documentation](#documentation) · [Interfaces](#interfaces) · [All interfaces and providers](https://github.com/AntelopeJS/antelopejs#ecosystem)

</div>

The AntelopeJS Resend module sends transactional email through the [Resend](https://resend.com) HTTP API. Your application modules call the email interface and do not depend on the provider.

## Interfaces

| Interface                                                                      | Documentation                                                         |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| [`@antelopejs/interface-email`](https://github.com/AntelopeJS/interface-email) | [Email](https://github.com/AntelopeJS/interface-email/tree/main/docs) |

The module implements `Send`, `SendBatch`, `SendTemplate` and `GetCapabilities`. It supports text and HTML, every kind of attachment, inline images, inline and hosted templates, tags, metadata, priority, scheduled sends and idempotency keys. `SendBatch` uses Resend's batch endpoint, 100 messages per request, and sends the messages that have attachments one by one.

Resend turns open and click tracking on per domain, not per message, so `GetCapabilities` reports both as `false`. The module refuses an option that Resend cannot honour, with an error that names it. [Sending](./docs/2.sending.md#refused-options) lists them.

## Install

```bash
ajs project modules add @antelopejs/resend
```

The module ships no default configuration. Add a `config` block and supply a Resend API key before you start the project.

## Configuration

Set `RESEND_API_KEY` in your runtime environment, and use a sender whose domain is verified in your Resend account. Do not commit the API key.

```typescript [antelope.config.ts]
import { defineConfig } from "@antelopejs/interface-core/config";

export default defineConfig({
  name: "my-project",
  modules: {
    resend: {
      source: {
        type: "package",
        package: "@antelopejs/resend",
        version: "~0.0.0",
      },
      config: {
        apiKey: "",
        defaultSender: {
          email: "noreply@example.com",
          name: "My project",
        },
      },
    },
  },
  envOverrides: {
    RESEND_API_KEY: "modules.resend.config.apiKey",
  },
});
```

| Key                | Description                                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `apiKey`           | Required Resend API key, supplied through `RESEND_API_KEY` in the example. A key restricted to sending is enough.              |
| `defaultSender`    | Optional sender, an address or `{ email, name? }`, used when a message has no `from`.                                          |
| `emailWhitelist`   | Optional array of regular-expression strings applied to `to`, `cc` and `bcc`. An omitted or empty array allows all recipients. |
| `requestTimeoutMs` | Optional limit on one API request, its retries included, in milliseconds. Default 30000.                                       |
| `baseUrl`          | Optional URL of the API. Default `https://api.resend.com`.                                                                     |

Without a message sender or `defaultSender`, sending returns a `MISSING_SENDER` error. To restrict development recipients, set `emailWhitelist` to an array such as `["@example\\.com$"]`.

> **Warning:** If filtering leaves no `to` recipients, the module skips the send and returns a successful response without a message ID, even if `cc` or `bcc` recipients remain. Do not treat this response as proof of delivery.

## Quick start

In the module that sends email, add the interface:

```bash
pnpm add @antelopejs/interface-email
```

Call `Send` after AntelopeJS loads the configured Resend module:

```typescript
import { Send } from "@antelopejs/interface-email";

const result = await Send({
  to: "user@example.org",
  subject: "Welcome",
  text: "Your account is ready.",
  html: "<p>Your account is ready.</p>",
  providerOptions: { idempotencyKey: "welcome/42" },
});
```

`result.success` tells you whether Resend accepted the request, apart from the whitelist case above. A successful send has the status `queued` or `scheduled`, which does not confirm delivery. On a failure, `result.error` holds the error code and message.

The status `unknown` means that Resend may have accepted the email, for example when the connection was lost. With an `idempotencyKey` of your own, repeat the same call: Resend sends the email once per key for 24 hours. [Safe retries](./docs/2.sending.md#safe-retries) has the details.

## Documentation

| Page                                     | What it covers                                                  |
| ---------------------------------------- | --------------------------------------------------------------- |
| [Introduction](./docs/1.introduction.md) | Configuration and capabilities                                  |
| [Sending](./docs/2.sending.md)           | The mapping of each option, batches, templates, errors, retries |
| [Performance](./docs/3.performance.md)   | The measurements behind the client and the concurrency          |
| [Testing](./docs/4.testing.md)           | The local stand-in and the run on a real account                |

The [email interface](https://github.com/AntelopeJS/interface-email/tree/main/docs) documents the contract. [Resend's API reference](https://resend.com/docs/api-reference/emails/send-email) documents the provider.

## Compatibility

<!-- antelopejs-docs-compat:start -->

| Package                       | Supported | Tested with |
| ----------------------------- | --------- | ----------- |
| `@antelopejs/interface-core`  | `~0.5.1`  | `0.5.5`     |
| `@antelopejs/interface-email` | `~0.2.2`  | `0.2.3`     |

<!-- antelopejs-docs-compat:end -->

## Contributing

Use the Node.js version in `.nvmrc` and the pnpm version in the `packageManager` field of `package.json`:

```bash
pnpm install --frozen-lockfile
pnpm prepack
pnpm lint
pnpm format:check
pnpm knip
pnpm typecheck
pnpm test
```

The tests run on a local stand-in of the Resend API. They need no API key and send no email. Nobody has run them on a real account yet; [Testing](./docs/4.testing.md#run-on-a-real-account) says how. Read the [contribution guidelines](CONTRIBUTING.md) before opening a pull request.

## Part of AntelopeJS

This package belongs to [AntelopeJS](https://github.com/AntelopeJS/antelopejs), the TypeScript framework where modules depend on contracts and the application chooses the provider. The open-source back office [AntelopeJS DMS](https://github.com/AntelopeJS/dms) is built on it.

<!-- antelopejs-framework-modules:start -->

| Area         | Contracts                                                                                                                                                                                                                                                                                                                                                                                                                  | Providers                                                                                                                                                                                                                                           |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API          | [`interface-api`](https://github.com/AntelopeJS/interface-api) · [`interface-api-util`](https://github.com/AntelopeJS/interface-api-util) · [`interface-data-api`](https://github.com/AntelopeJS/interface-data-api)                                                                                                                                                                                                       | [`api`](https://github.com/AntelopeJS/api)                                                                                                                                                                                                          |
| Auth         | [`interface-auth`](https://github.com/AntelopeJS/interface-auth)                                                                                                                                                                                                                                                                                                                                                           | [`auth-jwt`](https://github.com/AntelopeJS/auth-jwt)                                                                                                                                                                                                |
| Database     | [`interface-database`](https://github.com/AntelopeJS/interface-database) · [`interface-database-decorators`](https://github.com/AntelopeJS/interface-database-decorators) · [`interface-database-catalog`](https://github.com/AntelopeJS/interface-database-catalog) · [`interface-mongodb`](https://github.com/AntelopeJS/interface-mongodb) · [`interface-rethinkdb`](https://github.com/AntelopeJS/interface-rethinkdb) | [`postgres`](https://github.com/AntelopeJS/postgres) · [`mysql`](https://github.com/AntelopeJS/mysql) · [`mongodb`](https://github.com/AntelopeJS/mongodb) · [`rethinkdb`](https://github.com/AntelopeJS/rethinkdb)                                 |
| Redis        | [`interface-redis`](https://github.com/AntelopeJS/interface-redis) · [`interface-redis-scheduler`](https://github.com/AntelopeJS/interface-redis-scheduler)                                                                                                                                                                                                                                                                | [`redis`](https://github.com/AntelopeJS/redis)                                                                                                                                                                                                      |
| Email        | [`interface-email`](https://github.com/AntelopeJS/interface-email)                                                                                                                                                                                                                                                                                                                                                         | [`nodemailer`](https://github.com/AntelopeJS/nodemailer) · [`brevo`](https://github.com/AntelopeJS/brevo)                                                                                                                                           |
| File storage | [`interface-file-storage`](https://github.com/AntelopeJS/interface-file-storage)                                                                                                                                                                                                                                                                                                                                           | [`file-storage-local`](https://github.com/AntelopeJS/file-storage-local) · [`file-storage-s3`](https://github.com/AntelopeJS/file-storage-s3)                                                                                                       |
| Payments     | [`interface-payment`](https://github.com/AntelopeJS/interface-payment) · [`interface-subscriptions`](https://github.com/AntelopeJS/interface-subscriptions) · [`interface-stripe`](https://github.com/AntelopeJS/interface-stripe)                                                                                                                                                                                         | [`stripe`](https://github.com/AntelopeJS/stripe) · [`mollie`](https://github.com/AntelopeJS/mollie) · [`checkout-com`](https://github.com/AntelopeJS/checkout-com) · [`payment-subscriptions`](https://github.com/AntelopeJS/payment-subscriptions) |

<!-- antelopejs-framework-modules:end -->

## License

[Apache-2.0](LICENSE)
