# Instrumenting a datastore with the OpenTelemetry API

This example application shows you how to instrument a datastore that New Relic doesn't support by using the [OpenTelemetry tracing API](https://opentelemetry.io/docs/languages/js/instrumentation/) with the New Relic [Hybrid Agent](../../hybrid-agent). We instrument a toy, SQL-like datastore called Simple Datastore (`simple-datastore.js`), hosted by a small [fastify](https://fastify.dev/) app.

This example replaces the [`newrelic.instrumentDatastore` example](../instrument-api/instrument-datastore), which instruments the same datastore with the `newrelic.instrumentDatastore` and `DatastoreShim` APIs. The `instrument*` APIs are planned for deprecation in Node.js agent v15 or later.

## Getting Started

1. Clone or fork this repository.
2. Navigate to this example's sub directory.
   ```
   cd newrelic-node-examples/custom-instrumentation/datastore
   ```
3. Install dependencies and run application.
   ```
   npm install
   cp env.sample .env
   # Fill out `NEW_RELIC_LICENSE_KEY` in .env and save
   # Start the application
   npm start
   ```
   You should see `[OTEL] instrumenting simple-datastore` and `Connected to simple-datastore` in the console.
4. Make requests to the application. The routes are `/query` and `/batch`.
   ```
   curl -X POST http://localhost:3000/query
   ```
   ```
   curl -X POST http://localhost:3000/batch
   ```

## How it works

`npm start` runs:

```sh
node -r newrelic -r ./instrumentation.js --env-file .env index.js
```

1. `-r newrelic` loads the agent first. Because `opentelemetry.enabled` is `true` in [newrelic.js](./newrelic.js), the agent registers itself as the global OpenTelemetry tracer provider and context manager.
2. `-r ./instrumentation.js` patches `SimpleDatastore.prototype.execute` and `SimpleDatastore.prototype.batch` so that each call is recorded as an OpenTelemetry `CLIENT` span.
3. [index.js](./index.js) starts a fastify server with two routes. The agent instruments fastify, so each request is a New Relic web transaction, and the spans from the datastore calls become datastore segments in it.

### Turning a span into a datastore segment

The agent records a span as a datastore query when it has:

* the `CLIENT` span kind
* `db.system.name`: the name of the datastore (`simple-datastore`)
* `server.address` and `server.port`: where the datastore is running

If any of these are missing, the agent records the span as an external call instead. The agent picks how to record a span when the span starts, so pass these attributes in the options to `startActiveSpan`, not later with `span.setAttribute`:

```js
tracer.startActiveSpan('execute', {
  kind: SpanKind.CLIENT,
  attributes: {
    'db.system.name': 'simple-datastore',
    'server.address': datastore.host,
    'server.port': Number(datastore.port),
    'db.namespace': datastore.database,
    'db.query.text': query
  }
}, async (span) => { /* ... */ })
```

The agent parses the SQL in `db.query.text` to name the segment. `SELECT * FROM users` becomes `Datastore/statement/simple-datastore/users/select`. For a batch, OpenTelemetry records one span with the queries joined by `; ` and the number of queries in `db.operation.batch.size`. The agent names the segment from the first query in the batch.

The agent renames the attributes it uses to New Relic's datastore attribute names, so they show up under different names in New Relic:

| Span attribute | Attribute in New Relic |
| --- | --- |
| `db.system.name` | `db.system` |
| `db.namespace` | `db.instance` |
| `server.address` | `server.address` and `peer.hostname` |
| `server.port` | `server.port`, and `peer.address` (`host:port`) |
| `db.query.text` | `db.query.text`, plus an obfuscated copy in `db.statement` |

The agent copies any other span attributes, such as `db.operation.batch.size`, as they are. `db.statement` follows the agent's `transaction_tracer.record_sql` [setting](https://docs.newrelic.com/docs/apm/agents/nodejs-agent/installation-configuration/nodejs-agent-configuration/), which replaces literal values with `?` by default. `db.query.text` is copied as it is, without obfuscation. The [OpenTelemetry database semantic conventions](https://opentelemetry.io/docs/specs/semconv/database/database-spans/) recommend leaving literal values out of `db.query.text` (for example, by using parameterized queries), so don't put sensitive values in it.

Like the shim example, this example doesn't instrument `connect` and `close`. They run when the app starts and stops, outside of any transaction, and `CLIENT` spans only create segments when a transaction is already active.

### Comparing with `newrelic.instrumentDatastore`

| `newrelic.instrumentDatastore` example | This example |
| --- | --- |
| `newrelic.instrumentDatastore({ absolutePath, moduleName, onRequire })` registers a hook that runs when the module is required | `instrumentation.js` requires the module and patches its prototype directly. Node.js caches modules, so `index.js` gets the patched class |
| `shim.setDatastore(moduleName)` | The `db.system.name` attribute |
| `shim.recordQuery(proto, 'execute', ...)` returning a `QuerySpec` | Wrap `execute` in `tracer.startActiveSpan('execute', { kind: SpanKind.CLIENT, attributes }, ...)` |
| `query: shim.FIRST` | The `db.query.text` attribute |
| `shim.recordBatchQuery(proto, 'batch', ...)` with `findBatchQueryArg` | Wrap `batch` in a `CLIENT` span with the queries joined in `db.query.text` and the count in `db.operation.batch.size`. The segment name doesn't have the `/batch` suffix the shim added |
| `promise: true` | `await` the original method inside the span callback, and end the span when the promise settles |
| `DatastoreParameters({ host, port_path_or_id, database_name })` | The `server.address`, `server.port`, and `db.namespace` attributes |
| `onError` handler for instrumentation failures | Errors from the original method are recorded on the span with `span.recordException` and `span.setStatus`, then re-thrown |
| No extra dependencies | `@opentelemetry/api` |

## Exploring Telemetry

1. After making requests to the application, wait a few minutes and go to New Relic. Select 'APM & Services', then the 'Example OTel Datastore App' entity, and then 'Distributed tracing'. You should see trace groups for the `/query` and `/batch` routes.
2. Select the `/query` trace group, then select a single trace. You should see a datastore span named `simple-datastore users select`, which the agent parsed from the query `SELECT * FROM users`.
3. Select the datastore span. In the 'Attributes' tab, you should see `db.system` (`simple-datastore`), `db.instance` (`DUMMY_DATABASE`), `db.statement`, `db.query.text`, `peer.hostname`, `peer.address`, `server.address`, and `server.port`. You won't see `db.system.name` or `db.namespace`, because the agent renames them (see [Turning a span into a datastore segment](#turning-a-span-into-a-datastore-segment)). If the datastore runs on `localhost` or `127.0.0.1`, `server.address`, `peer.hostname`, and `peer.address` show your host name instead.
4. Check out the `/batch` trace group as well. Its datastore span is named `simple-datastore orders select`, from the first query in the batch, and has a `db.operation.batch.size` attribute of `2`.
5. Select 'Databases' in the entity's left navigation. You should see `simple-datastore` with `select` operations on the `users` and `orders` tables.

## Description

This application consists of the following files:

* `index.js`: a simple fastify app that hosts a datastore and lets you make queries against it
* `simple-datastore.js`: a datastore called Simple Datastore that provides basic operations and queries. It's the same module as in the [`newrelic.instrumentDatastore` example](../instrument-api/instrument-datastore)
* `instrumentation.js`: all of the OpenTelemetry instrumentation is in here; the `npm start` command loads it after the agent and before `index.js`
* `newrelic.js`: a basic, sample New Relic configuration with the Hybrid Agent enabled
