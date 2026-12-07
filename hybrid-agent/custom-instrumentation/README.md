# Custom Instrumentation with the Hybrid Agent

These examples show how to instrument a library that neither the New Relic agent nor an existing OpenTelemetry instrumentation supports. Each one patches a small example library and records its work with the [OpenTelemetry tracing API](https://opentelemetry.io/docs/languages/js/instrumentation/). The [Hybrid Agent](../README.md) turns those spans into New Relic transactions and segments.

We are planning to deprecate the `newrelic.instrument*` APIs in Node.js agent v15 or later. Each example here replaces one of the [`instrument*` API examples](../../custom-instrumentation) and instruments the same example library, so you can compare the two side by side.

## Choosing a span kind

The Hybrid Agent decides what kind of New Relic telemetry to create from a span's kind and attributes. Use the [OpenTelemetry semantic conventions](https://opentelemetry.io/docs/specs/semconv/) for attribute names.

| Replaces                                           | Span kind        | Required attributes                                                           | Becomes in New Relic                        |
| -------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------- | ------------------------------------------- |
| `newrelic.instrument`                            | `INTERNAL`     | none                                                                          | A generic segment in the active transaction |
| `newrelic.instrumentDatastore`                   | `CLIENT`       | `db.system.name` (or `db.system`), `server.address`, `server.port`    | A datastore segment                         |
| `newrelic.instrumentWebframework`                | `SERVER`       | `http.request.method` (or `http.method`)                                  | A web transaction                           |
| `newrelic.instrumentMessages` (produce)          | `PRODUCER`     | `messaging.system`, `messaging.operation`, `messaging.destination.name` | A message producer segment                  |
| `newrelic.instrumentMessages` (consume)          | `CONSUMER`     | `messaging.system`, `messaging.operation`, `messaging.destination.name` | A message transaction                       |
| `newrelic.instrumentConglomerate`[^conglomerate] | Any of the above | Depends on the span kind                                                      | Depends on the span kind                    |

[^conglomerate]: `instrumentConglomerate` was for all-in-one modules that implement several kinds of service, such as a client for both a database and a message queue. OpenTelemetry doesn't need a separate pattern for this: give each operation the span kind and attributes that fit it, following the matching example below.
    

If a span is missing a required attribute, the agent falls back to a generic rule for that span kind. For example, a `CLIENT` span without the `db.*` and `server.*` attributes is recorded as an external call, not a datastore query. `INTERNAL`, `CLIENT`, and `PRODUCER` spans only create segments when a transaction is already active.

## Examples

* [instrument](./instrument): A simple job queue instrumented with `INTERNAL` spans. Shows how to time library methods and use `context.bind` to keep queued callbacks in the transaction that scheduled them.
* [instrument-datastore](./instrument-datastore): A toy datastore instrumented with `CLIENT` spans and database attributes.
* [instrument-web-framework](./instrument-web-framework): A hypothetical web framework instrumented with `SERVER` spans.
* [instrument-messages](./instrument-messages): A toy messaging library instrumented with `PRODUCER` and `CONSUMER` spans.

## Getting started

Each example follows the same pattern:

1. Enable the Hybrid Agent in `newrelic.js`:
   ```js
   exports.config = {
     opentelemetry: {
       enabled: true,
       traces: { enabled: true }
     }
   }
   ```
2. Add `@opentelemetry/api` as a dependency.
3. Load the agent first, then the file that patches the library:
   ```sh
   node -r newrelic -r ./instrumentation.js index.js
   ```
