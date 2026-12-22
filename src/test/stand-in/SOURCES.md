# Sources of the stand-in

Every behaviour the stand-in models, and what it rests on. Resend's documentation was read on 2026-12-22. Its pages are under `https://resend.com/docs/`, so "doc `api-reference/errors`" is `https://resend.com/docs/api-reference/errors`.

"Assumed" marks what no source states. No behaviour here was observed on a real account yet. [Testing](../../../docs/4.testing.md) says how to run the suite on one.

## Requests

| Behaviour                                                                                                                     | Basis                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| A request without a `User-Agent` is refused with 403                                                                          | doc `api-reference/introduction` ("User-Agent")                                                                                    |
| …with the text `error code: 1010`, which is not JSON                                                                          | doc `dashboard/emails/custom-headers` ("a 403 error with error code 1010"); the exact text is assumed                              |
| An error is JSON with `statusCode`, `name` and `message`                                                                      | `resend` 6.50.1, `src/interfaces.ts` (`ErrorResponse`); the names and messages of `answers.ts` are from doc `api-reference/errors` |
| No `Authorization`: 401 `missing_api_key`. An unknown key on a sending endpoint: 401 `validation_error`, "API key is invalid" | doc `api-reference/errors`                                                                                                         |
| 10 requests per second, in a one-second window, without a burst allowance. The next one is 429 `rate_limit_exceeded`          | doc `knowledge-base/account-quotas-and-limits` ("Rate Limits"), doc `api-reference/rate-limit`                                     |
| …with `ratelimit-limit`, `ratelimit-remaining`, `ratelimit-reset` and `retry-after`, in seconds                               | doc `api-reference/rate-limit`                                                                                                     |
| …where a refused request counts in its window                                                                                 | assumed                                                                                                                            |
| An unknown path: 404 `not_found`. Another method than `POST`: 405 `method_not_allowed`                                        | doc `api-reference/errors`                                                                                                         |
| The checks run in this order: `User-Agent`, key, rate, path, idempotency key, email                                           | assumed                                                                                                                            |

## Idempotency

| Behaviour                                                                     | Basis                                                                                                          |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Both sending endpoints read `Idempotency-Key`                                 | doc `dashboard/emails/idempotency-keys`                                                                        |
| A key has 1 to 256 characters, or the answer is 400 `invalid_idempotency_key` | doc `api-reference/errors`                                                                                     |
| A repeated key with the same body gets the first answer, and sends nothing    | doc `dashboard/emails/idempotency-keys`                                                                        |
| …with another body: 409 `invalid_idempotent_request`                          | doc `api-reference/errors`                                                                                     |
| …while the first request still runs: 409 `concurrent_idempotent_requests`     | doc `api-reference/errors`, doc `dashboard/emails/idempotency-keys` ("it is safe to retry this request later") |
| A key belongs to one method and endpoint                                      | doc `api-reference/errors` ("used with this HTTP method and endpoint")                                         |
| A refused request does not take its key                                       | assumed for emails. Doc `api-reference/events/send-event` says it of events ("A failed request isn't stored")  |
| Keys expire after 24 hours                                                    | doc `dashboard/emails/idempotency-keys` (not modelled: no test runs that long)                                 |

## Emails

| Behaviour                                                                         | Basis                                                                                                                                                                                                |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /emails` answers 200 with the `id` of the email                             | doc `api-reference/emails/send-email`                                                                                                                                                                |
| An invalid email is refused with 422                                              | doc `knowledge-base/what-email-addresses-to-use-for-testing` for blocked domains, doc `api-reference/errors` for a missing field. Assumed for the rest: that page lists `validation_error` under 400 |
| `from`, `to` and `subject` are required: 422 `missing_required_field`             | doc `api-reference/emails/send-email`, doc `api-reference/errors`; the message is assumed                                                                                                            |
| …and one of `html`, `text` or `template`                                          | assumed                                                                                                                                                                                              |
| An address is `email` or `Name <email>`, with an optional quoted name             | doc `api-reference/emails/send-email`; the quoted name is RFC 5322, and Resend accepting it is assumed                                                                                               |
| `to` holds at most 50 addresses                                                   | doc `api-reference/emails/send-email`                                                                                                                                                                |
| A recipient at `example.com` or `test.com` is refused with 422                    | doc `knowledge-base/what-email-addresses-to-use-for-testing`; the wording is assumed                                                                                                                 |
| At most 75 tags                                                                   | doc `dashboard/emails/tags`                                                                                                                                                                          |
| A tag's name and value hold 1 to 256 ASCII letters, digits, underscores or dashes | doc `api-reference/emails/send-email`; the minimum of 1 is assumed                                                                                                                                   |
| `scheduled_at` is at most 30 days ahead                                           | doc `dashboard/emails/schedule-email`                                                                                                                                                                |
| `scheduled_at` in words, such as `in 1 min`                                       | doc `dashboard/emails/schedule-email` (not modelled: the module sends ISO 8601 only)                                                                                                                 |
| An attachment has `content` or `path`, or the answer is 422 `invalid_attachment`  | doc `api-reference/errors`                                                                                                                                                                           |
| A `content_id` has fewer than 128 characters                                      | doc `dashboard/emails/embed-inline-images`                                                                                                                                                           |
| `.exe`, `.bat`, `.js` and `.vbs` files are refused                                | doc `knowledge-base/what-attachment-types-are-not-supported`, which lists more; the 422 is assumed                                                                                                   |
| The 40 MB limit of an email                                                       | doc `dashboard/emails/attachments` (not modelled)                                                                                                                                                    |

## Templates

| Behaviour                                                                  | Basis                                                                                     |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `template` takes the ID or the alias of a published template               | doc `api-reference/emails/send-email`                                                     |
| …and is refused beside `html` or `text`                                    | doc `api-reference/emails/send-email`                                                     |
| `from` and `subject` may come from the template, and the request's own win | doc `api-reference/emails/send-email`                                                     |
| A variable without a value or a fallback is refused as a validation error  | doc `dashboard/templates/template-variables` ("Validation errors")                        |
| A variable is a string or a number                                         | doc `api-reference/emails/send-email`                                                     |
| An unknown or unpublished template is refused with 422                     | doc `api-reference/emails/send-email` ("Only published templates"); the 422 is assumed    |
| `order-confirmation`, with `PRODUCT` and `PRICE`                           | the example of doc `dashboard/templates/template-variables`; `PRICE` has no fallback here |
| `bare`, without a sender or a subject                                      | made up, to test the fields a template leaves out                                         |

## Batches

| Behaviour                                                                          | Basis                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /emails/batch` takes 1 to 100 emails                                         | doc `api-reference/emails/send-batch-emails`; the 422 is assumed                                                                                                                                                                                      |
| `attachments` is not supported in a batch                                          | doc `api-reference/emails/send-batch-emails`; that Resend refuses it, and does not ignore it, is assumed                                                                                                                                              |
| `data` holds the IDs in the order of the request                                   | doc `api-reference/emails/send-batch-emails` ("Response format")                                                                                                                                                                                      |
| `x-batch-validation: strict`, the default: one invalid email refuses the batch     | doc `dashboard/emails/batch-sending` ("Limitations"), doc `cli` (`--batch-validation`)                                                                                                                                                                |
| `x-batch-validation: permissive`: valid emails are sent, invalid ones reported     | doc `cli` (`--batch-validation`); Resend's changelog of 2025-09-19, "Batch Validation Modes", read in a search index because its page now redirects to the batch reference; `resend` 6.50.1, `src/batch/interfaces/create-batch-options.interface.ts` |
| …with `errors`, whose `index` is the position in the request                       | the same changelog and interface                                                                                                                                                                                                                      |
| …and `data`, which skips the refused emails                                        | the same changelog ("The `data` array returns all valid emails"). Its example does not settle the order, so the module trusts `data` only when the IDs and the errors add up to the request                                                           |
| …where an email Resend refuses for another reason than its fields still gets an ID | not modelled. The tests of `resend-rs` (`src/batch.rs`, `permissive_error`) saw that on the real API: a recipient the account may not write to got an ID and no error, and the email then read `failed`                                               |

## What the tests set themselves

A test makes these happen, because Resend has no way to ask for them:

- `faults` and `outage` answer with an error, drop the connection or never answer, before or after the emails are created. The errors are the 500, the 503 and the quota errors of doc `api-reference/errors`.
- `holdKey` makes a key look taken by a request that still runs.
- `latencyMs` delays every answer.
- `requestsPerSecond` changes the requests allowed per second, which Resend raises on demand (doc `api-reference/rate-limit`).
