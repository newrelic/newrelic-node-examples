# Instrumenting a messaging library with the OpenTelemetry API

This example application shows you how to instrument a messaging library that New Relic doesn't support by using the [OpenTelemetry tracing API](https://opentelemetry.io/docs/languages/js/instrumentation/) with the New Relic [Hybrid Agent](../../hybrid-agent). We instrument a toy messaging library called Nifty Messages (`nifty-messages.js`), used by a small [Express](https://expressjs.com/) app.

This example replaces the [`newrelic.instrumentMessages` example](../instrument-api/instrument-messages), which instruments the same library with the `newrelic.instrumentMessages` and `MessageShim` APIs. The `instrument*` APIs are planned for deprecation in Node.js agent v15 or later. See that example's README for an introduction to what a messaging library does and what's worth recording.

## Getting Started

1. Clone or fork this repository.
2. Navigate to this example's sub directory.
   ```
   cd newrelic-node-examples/custom-instrumentation/messaging
   ```
3. Install dependencies and run application.
   ```
   npm install
   cp env.sample .env
   # Fill out `NEW_RELIC_LICENSE_KEY` in .env and save
   # Start the application
   npm start
   ```
   You should see `[OTEL] instrumenting nifty-messages` and `Server started at http://127.0.0.1:3000` in the console.

   The app has four endpoints: `/` gets a message, `/purge` purges a queue, `/publish` publishes the message in the `msg` query parameter, and `/subscribe` subscribes to a queue. All of them accept a `queue` query parameter, which defaults to `main`.
4. Make requests to the application. The order matters, because the queue is kept in memory.
   ```sh
   # Publish two messages
   curl 'http://localhost:3000/publish?msg=hello'
   curl 'http://localhost:3000/publish?msg=goodbye'

   # Fetch the two messages
   curl 'http://localhost:3000/'
   curl 'http://localhost:3000/'

   # Publish two messages but immediately purge them
   curl 'http://localhost:3000/publish?msg=hello+again'
   curl 'http://localhost:3000/publish?msg=goodbye+again'
   curl 'http://localhost:3000/purge'

   # Subscribe to get all messages
   curl 'http://localhost:3000/subscribe'

   # Publish two more
   curl 'http://localhost:3000/publish?msg=hello+yet+again'
   curl 'http://localhost:3000/publish?msg=goodbye+yet+again'

   # Get the messages processed by the subscription
   curl 'http://localhost:3000/'
   ```

## How it works

`npm start` runs:

```sh
node -r newrelic -r ./instrumentation.js --env-file .env index.js
```

1. `-r newrelic` loads the agent first. Because `opentelemetry.enabled` is `true` in [newrelic.js](./newrelic.js), the agent registers itself as the global OpenTelemetry tracer provider and context manager.
2. `-r ./instrumentation.js` patches `Client.prototype.publish`, `getMessage`, `subscribe`, and `purge` so that each operation is recorded as an OpenTelemetry span.
3. [index.js](./index.js) starts an Express server. The agent instruments Express, so each request is a New Relic web transaction, and the spans from the messaging calls become segments in it.

Each operation uses the span kind that gets it recorded the right way in New Relic:

| Operation | Span kind | Span name | Becomes in New Relic |
| --- | --- | --- | --- |
| `publish` | `PRODUCER` | `publish main` | A `MessageBroker/nifty-messages/publish/Produce/Named/main` segment in the `/publish` transaction |
| `getMessage` | `CONSUMER` | `receive main` | A `receive main` segment in the `/` transaction |
| A message delivered to a `subscribe` handler | `CONSUMER` | `process main` | Its own message transaction, `OtherTransaction/Message/nifty-messages/process/Named/main` |
| `purge` | `INTERNAL` | `purge main` | A `purge main` segment in the `/purge` transaction |

### Turning a span into a messaging segment or transaction

The agent records a `PRODUCER` or `CONSUMER` span as messaging when it has:

* `messaging.system`: the name of the messaging library (`nifty-messages`)
* `messaging.operation.name`: the operation, such as `publish`, `receive`, or `process`
* `messaging.destination.name`: the queue or topic (`main`)

The agent also accepts `messaging.operation` in place of `messaging.operation.name`, from older versions of the [OpenTelemetry messaging semantic conventions](https://opentelemetry.io/docs/specs/semconv/messaging/messaging-spans/). It picks how to record a span when the span starts, so pass these attributes in the options to `startActiveSpan`, not later with `span.setAttribute`.

The agent puts the operation name where the shim put the destination type, so the names are different from the shim example. For example, the shim's `MessageBroker/nifty-messages/Queue/Produce/Named/main` becomes `MessageBroker/nifty-messages/publish/Produce/Named/main`.

### Getting a message

The semantic conventions use the `CLIENT` span kind for pulling a message from a queue. The agent has no rule for messaging `CLIENT` spans, and records them as `External/unknown`. So the example uses a `CONSUMER` span, which is what earlier versions of the conventions used. A `CONSUMER` span that starts inside a transaction, like the `/` route, becomes a segment in that transaction, and the agent adds a `message.queueName` attribute to the transaction.

### Starting a transaction for each subscribed message

The agent starts a new transaction for a `CONSUMER` span only when no transaction is active. Nifty Messages delivers a message to its subscribers from inside `publish`, so the subscriber's handler runs inside the `/publish` transaction. A `CONSUMER` span started there would become a segment in `/publish` instead of a transaction of its own.

The usual OpenTelemetry way to start a span outside the current trace, passing `{ root: true }` or `ROOT_CONTEXT` to `startActiveSpan`, doesn't help here. The agent decides whether to start a transaction from the active context, not from the context passed to `startActiveSpan`. So the instrumentation saves the active context when it loads, before the app has started any transactions, and processes each message in it:

```js
// At the top of instrumentation.js, before any transaction has started
const NO_TRANSACTION_CONTEXT = context.active()

// For each message delivered to a subscriber
context.with(NO_TRANSACTION_CONTEXT, () => {
  tracer.startActiveSpan(`process ${message.queueName}`, {
    kind: SpanKind.CONSUMER,
    attributes: { /* messaging.* attributes */ }
  }, (span) => { /* call the handler, then span.end() */ })
})
```

Ending the `CONSUMER` span ends the message transaction it started. With a real message broker, the client may run your handler in whatever context it was registered or triggered in. If your consumer spans show up as segments in an unrelated transaction, use the same approach.

### Callbacks

`publish`, `getMessage`, and `purge` take a callback. The instrumentation ends the span when the callback is called, and records an error passed to the callback on the span. The callback then runs in the context the method was called in, not inside the span, so work done in the callback isn't counted as part of the operation. This replaces `callback: shim.LAST` in the shim's `MessageSpec`.

The agent reports an exception recorded on a span with an `ERROR` status as an error on the transaction. For example, purging a queue that doesn't exist yet reports an `unknown queue` error on the `/purge` transaction.

### Distributed tracing

Nifty Messages doesn't have message headers, so this example doesn't connect the transaction that published a message to the one that processed it. They're separate traces. With a broker that supports headers, you'd inject the trace context into the message when publishing, inside the `PRODUCER` span, and extract it when processing:

```js
// When publishing
const headers = {}
propagation.inject(context.active(), headers)

// When processing
context.with(NO_TRANSACTION_CONTEXT, () => {
  const parentContext = propagation.extract(context.active(), message.headers)
  tracer.startActiveSpan(name, options, parentContext, (span) => { /* ... */ })
})
```

### Comparing with `newrelic.instrumentMessages`

| `newrelic.instrumentMessages` example | This example |
| --- | --- |
| `newrelic.instrumentMessages({ absolutePath, moduleName, onRequire })` registers a hook that runs when the module is required | `instrumentation.js` requires the module and patches its prototype directly. Node.js caches modules, so `index.js` gets the patched class |
| `shim.setLibrary('nifty-messages')` | The `messaging.system` attribute |
| `shim.recordProduce(proto, 'publish', ...)` | Wrap `publish` in a `PRODUCER` span |
| `shim.recordConsume(proto, 'getMessage', ...)` | Wrap `getMessage` in a `CONSUMER` span |
| `shim.recordSubscribedConsume(proto, 'subscribe', ...)` with `consumer: shim.LAST` starts a message transaction for each message | Wrap the handler passed to `subscribe`, and start a `CONSUMER` span for each message in a context with no transaction |
| `shim.recordPurgeQueue(proto, 'purge', ...)` | Wrap `purge` in an `INTERNAL` span |
| `destinationName` and `destinationType: shim.QUEUE` in the `MessageSpec` | The `messaging.destination.name` attribute. The agent doesn't use a destination type |
| `callback: shim.LAST` | Wrap the callback to end the span, then run the callback in the caller's context |
| `parameters` with the message text | Not recorded. The semantic conventions don't record message bodies by default, because they can contain sensitive data |
| No extra dependencies | `@opentelemetry/api` |

## Exploring Telemetry

1. After making the requests above, wait a few minutes and go to New Relic. Select 'APM & Services', then the 'Example OTel Messaging App' entity.
2. Select 'Transactions'. You should see a web transaction for each Express route. Change the transaction type from 'Web' to 'Non-web' to see the message transaction for the subscription, `OtherTransaction/Message/nifty-messages/process/Named/main`, with one call for each of the two messages published after subscribing.
3. Select 'Distributed tracing', then a `/publish` trace. You should see a `MessageBroker/nifty-messages/publish/Produce/Named/main` segment. Toggle 'Show in-process spans' to see it if it's hidden.
4. Look at a `/` trace for the `receive main` segment, and a `/purge` trace for the `purge main` segment. The `/purge` trace from the README's requests doesn't have an error, because the `main` queue already exists by then.

## Description

This application consists of the following files:

* `index.js`: a simple Express app that uses the toy messaging library. It's the same app as in the [`newrelic.instrumentMessages` example](../instrument-api/instrument-messages)
* `nifty-messages.js`: a toy messaging library called Nifty Messages that has four methods, `publish`, `purge`, `subscribe`, and `getMessage`. It's the same module as in the [`newrelic.instrumentMessages` example](../instrument-api/instrument-messages)
* `instrumentation.js`: all of the OpenTelemetry instrumentation is in here; the `npm start` command loads it after the agent and before `index.js`
* `newrelic.js`: a basic, sample New Relic configuration with the Hybrid Agent enabled
