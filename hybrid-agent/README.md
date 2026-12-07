# Hybrid Agent (OpenTelemetry API) Examples

The New Relic Node.js Hybrid Agent lets the [New Relic Node.js APM agent](https://github.com/newrelic/node-newrelic) collect telemetry produced through the [OpenTelemetry](https://opentelemetry.io/) APIs. OpenTelemetry instrumentations, and any code you write against `@opentelemetry/api`, report to New Relic alongside the agent's own instrumentation, and they share the same transactions, distributed traces, and dashboards.

The Hybrid Agent became generally available in Node.js agent **v13.13.0**, which is the minimum version these examples support.

* Official documentation: [OpenTelemetry API support](https://docs.newrelic.com/docs/apm/agents/manage-apm-agents/opentelemetry-api-support/)
* Background: [Building future-proof observability with OpenTelemetry APIs and New Relic agents](https://newrelic.com/blog/apm/building-future-proof-observability-with-opentelemetry-apis-and-new-relic-agents)

## What it does

When the Hybrid Agent is enabled, the agent registers itself as the global OpenTelemetry provider for each supported signal:

* **Traces**: the agent provides the OpenTelemetry tracer provider, context manager, and propagator. Spans are converted into New Relic transactions and segments. Server and consumer spans start transactions; client, producer, and internal spans become segments within the active transaction. Context flows in both directions, so OpenTelemetry spans and agent-instrumented code nest correctly within the same trace.
* **Metrics**: metrics recorded through the OpenTelemetry metrics API are exported to New Relic and attached to the application entity the agent reports to.
* **Logs**: logs emitted through the OpenTelemetry logs API are forwarded to New Relic. This depends on application log forwarding (`application_logging.forwarding.enabled`), which must also be enabled.

You don't need to install or configure an OpenTelemetry SDK or exporter. The agent provides that piece and sends everything over its existing connection to New Relic.

## Enabling the Hybrid Agent

Turn on the feature in `newrelic.js`:

```js
exports.config = {
  opentelemetry: {
    enabled: true,				// default: false
    traces: { enabled: true },  // default: true
    metrics: { enabled: true }, // default: true
    logs: { enabled: true }     // default: true
  }
}
```

Or with environment variables:

```sh
NEW_RELIC_OPENTELEMETRY_ENABLED=true
NEW_RELIC_OPENTELEMETRY_TRACES_ENABLED=true
NEW_RELIC_OPENTELEMETRY_METRICS_ENABLED=true
NEW_RELIC_OPENTELEMETRY_LOGS_ENABLED=true
```

`opentelemetry.enabled` is the global switch. When it's `false`, none of the signals are bridged, whatever their individual settings say.

Load the agent first, then register any OpenTelemetry instrumentations:

```sh
node -r newrelic -r ./otel-instrumentation.js index.js
```

Some tips:

* If you register an OpenTelemetry instrumentation for a library the agent already instruments, such as `express` or `http`, disable the agent's instrumentation for that library so it isn't recorded twice. See [web-app/newrelic.js](./web-app/newrelic.js) for an example.
* The agent needs its `@opentelemetry/*` dependencies at runtime. If they are stripped from your install (for example, in a slimmed-down bundle), the agent won't start while `opentelemetry.enabled` is `true`.

## Examples

* [Custom Instrumentation](./custom-instrumentation): Patches libraries that neither the agent nor OpenTelemetry instruments, and records them with the OpenTelemetry tracing API. These are the replacements for the `newrelic.instrument*` API examples in [../custom-instrumentation](../custom-instrumentation), which are planned for deprecation in Node.js agent v15 or later.
* [GCP Pub/Sub](./gcp-pubsub): A Google Cloud Pub/Sub publisher and subscriber using the client library's built-in OpenTelemetry tracing (`enableOpenTelemetryTracing: true`). Shows the library's publish spans recorded inside an agent background transaction, and the subscriber receiving those messages.
* [GraphQL](./graphql): An Apollo Server and an Express GraphQL server instrumented with `@opentelemetry/instrumentation-graphql`. Shows OpenTelemetry GraphQL spans nested inside agent-created web transactions.
* [Messaging](./messaging): A RabbitMQ producer and consumer instrumented with `@opentelemetry/instrumentation-amqplib`. Shows OpenTelemetry producer and consumer spans turned into New Relic message transactions and segments.
* [oRPC](./orpc): A Fastify server using [oRPC](https://www.npmjs.com/package/@orpc/server) with its built-in `@orpc/otel` instrumentation. Shows how a library that ships its own OpenTelemetry instrumentation reports to New Relic.
* [Web App](./web-app): An Express and Knex (Postgres) web app instrumented entirely with OpenTelemetry instrumentations (`http`, `express`, `knex`, `undici`), with the matching agent instrumentation disabled. Also records custom counters with the OpenTelemetry metrics API and shows distributed tracing between two services.
