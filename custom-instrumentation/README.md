## Custom Instrumentation

This folder contains example applications that add custom instrumentation to an application monitored by the New Relic Node.js agent. Some use the [OpenTelemetry API](https://opentelemetry.io/docs/languages/js/instrumentation/) with the [Hybrid Agent](../hybrid-agent) to instrument libraries the agent doesn't support. Others use the [agent API](https://newrelic.github.io/node-newrelic/API.html) to create transactions, segments, attributes, events, and metrics.

> [!IMPORTANT]
> We are planning to deprecate the `newrelic.instrument*` APIs (`instrument`, `instrumentDatastore`, `instrumentWebframework`, `instrumentMessages`, and `instrumentConglomerate`) in Node.js agent v15 or later. To instrument a library the agent doesn't support, use the OpenTelemetry API examples below. The `instrument*` API examples are still available in [instrument-api](./instrument-api) for reference.
>
> The other agent APIs shown here, such as `startSegment`, `startBackgroundTransaction`, and `startWebTransaction`, aren't affected.

## Instrumenting a library with the OpenTelemetry API

These examples patch a small example library and record its work with the OpenTelemetry tracing API. The Hybrid Agent turns those spans into New Relic transactions and segments. Each one replaces one of the [`instrument*` API examples](./instrument-api) and instruments the same example library, so you can compare the two side by side.

* [Job Queue](./job-queue): A simple job queue instrumented with `INTERNAL` spans. Shows how to time library methods and use `context.bind` to keep queued callbacks in the transaction that scheduled them.
* [Datastore](./datastore): A toy SQL-like datastore instrumented with `CLIENT` spans. Shows which `db.*` and `server.*` attributes make the agent record a span as a datastore query, and how to record a batch of queries.
* [Web Framework](./web-framework): A hypothetical web framework instrumented with a `SERVER` span for each request and `INTERNAL` spans for middleware, route handlers, and views. Shows how to start and name a web transaction, continue a distributed trace, and why to turn off the agent's `http` instrumentation.
* [Messaging](./messaging): A toy messaging library instrumented with `PRODUCER` and `CONSUMER` spans.

### Choosing a span kind

The Hybrid Agent decides what kind of New Relic telemetry to create from a span's kind and attributes. Use the [OpenTelemetry semantic conventions](https://opentelemetry.io/docs/specs/semconv/) for attribute names.

| Replaces | Span kind | Required attributes | Becomes in New Relic |
| --- | --- | --- | --- |
| `newrelic.instrument` | `INTERNAL` | none | A generic segment in the active transaction |
| `newrelic.instrumentDatastore` | `CLIENT` | `db.system.name` (or `db.system`), `server.address`, `server.port` | A datastore segment |
| `newrelic.instrumentWebframework` | `SERVER` | `http.request.method` (or `http.method`) | A web transaction |
| `newrelic.instrumentMessages` (produce) | `PRODUCER` | `messaging.system`, `messaging.operation`, `messaging.destination.name` | A message producer segment |
| `newrelic.instrumentMessages` (consume) | `CONSUMER` | `messaging.system`, `messaging.operation`, `messaging.destination.name` | A message transaction |
| `newrelic.instrumentConglomerate`[^conglomerate] | Any of the above | Depends on the span kind | Depends on the span kind |

[^conglomerate]: `instrumentConglomerate` was for all-in-one modules that implement several kinds of service, such as a client for both a database and a message queue. OpenTelemetry doesn't need a separate pattern for this: give each operation the span kind and attributes that fit it, following the matching example above.

If a span is missing a required attribute, the agent falls back to a generic rule for that span kind. For example, a `CLIENT` span without the `db.*` and `server.*` attributes is recorded as an external call, not a datastore query. `INTERNAL`, `CLIENT`, and `PRODUCER` spans only create segments when a transaction is already active. `SERVER` and `CONSUMER` spans only start a transaction when none is active. If one is, for example because the agent's `http` instrumentation already started a transaction for the request, they're recorded as segments in it instead.

### Getting started

Each OpenTelemetry example follows the same pattern:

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

See the [Hybrid Agent README](../hybrid-agent) for more about enabling and configuring the Hybrid Agent.

## Agent API examples

* [Attributes, Events, and Metrics](./attributes-events-metrics) - example application that demonstrates how to create custom [attributes](https://newrelic.github.io/node-newrelic/API.html#addCustomAttribute), [events](https://newrelic.github.io/node-newrelic/API.html#recordCustomEvent), and [metrics](https://newrelic.github.io/node-newrelic/API.html#recordMetric).
* [Background Transactions](./background-transactions) - example application that uses the newrelic API to create [background transactions](https://newrelic.github.io/node-newrelic/API.html#startBackgroundTransaction)
* [Distributed tracing](./distributed-tracing/) - example application that demonstrates distributed tracing
* [Segments](./segments) - example application that demonstrates how to use the [newrelic.startSegment API](https://newrelic.github.io/node-newrelic/API.html#startSegment) in a variety of cases: callback-based, promise-based, asyncronously, and syncronously
* [Start Web Transaction](./start-web-transaction/) - example application that demonstrates how to use [newrelic.startWebTransaction](https://newrelic.github.io/node-newrelic/API.html#startWebTransaction).
* [URL Obfuscation](./url-obfuscation) - example application that demonstrates how to use [url_obfuscation rules](https://docs.newrelic.com/docs/apm/agents/nodejs-agent/installation-configuration/nodejs-agent-configuration/#url-obfuscation) to scrub PII from span names and attributes.

## Purpose of Instrumentation

Instrumentation for Node.js holds two purposes. The first is to give users detailed information about what happens on their server. The more things instrumented, the more detailed your dashboard graphs will be. The second purpose is to maintain the transaction context; this is done by the context manager and is explained in more detail in the [Job Queue example](./job-queue).

### Questions?

We have an extensive [help site](https://support.newrelic.com/) as well as [documentation](https://docs.newrelic.com/). If you can't find your answers there, please drop us a line on the [community forum](https://discuss.newrelic.com/).
