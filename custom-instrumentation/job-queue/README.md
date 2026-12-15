# Instrumenting a simple module with the OpenTelemetry API

This example application shows you how to instrument a module that New Relic doesn't support by using the [OpenTelemetry tracing API](https://opentelemetry.io/docs/languages/js/instrumentation/) with the New Relic [Hybrid Agent](../../hybrid-agent). We instrument a rudimentary job queue (`job-queue.js`) that schedules and runs a series of basic jobs.

This example replaces the [`newrelic.instrument` example](../instrument-api/instrument), which instruments the same job queue with the `newrelic.instrument` and `shim.record` APIs. The `instrument*` APIs are planned for deprecation in Node.js agent v15 or later.

## Getting Started

1. Clone or fork this repository.
2. Navigate to this example's sub directory
   ```
   cd newrelic-node-examples/custom-instrumentation/job-queue
   ```
3. Install dependencies and run application.
   ```
   npm install
   cp env.sample .env
   # Fill out `NEW_RELIC_LICENSE_KEY` in .env and save
   # Start the application
   npm start
   ```
4. The app will automatically start adding example jobs to a queue and run them. You should see the following in the console:
   ```
   [OTEL] instrumenting job-queue
   Callback job done
   Promise job done
   ```

## How it works

`npm start` runs:

```sh
node -r newrelic -r ./instrumentation.js --env-file .env index.js
```

1. `-r newrelic` loads the agent first. Because `opentelemetry.enabled` is `true` in [newrelic.js](./newrelic.js), the agent registers itself as the global OpenTelemetry tracer provider and context manager.
2. `-r ./instrumentation.js` patches `Queue.prototype.scheduleJob` and `Queue.prototype.runJobs` so that each call is recorded as an OpenTelemetry span.
3. [index.js](./index.js) starts three background transactions with `newrelic.startBackgroundTransaction`, schedules a job in each of the first two, and runs the queue in the third.

All of the spans are `INTERNAL` spans (the default span kind), which the agent records as generic segments in the active transaction. `INTERNAL` spans don't start transactions, which is why `index.js` creates them with the agent API. If your code already runs inside a transaction the agent creates, such as a web request handled by an instrumented framework, you don't need `startBackgroundTransaction`.

### Keeping jobs in the right transaction

A job is stored when it's scheduled and runs later, when `runJobs` is called. Without instrumentation, a job runs in whichever transaction calls `runJobs` (`thirdTransaction`), not the one that scheduled it. To fix this, the instrumentation binds each job to the active OpenTelemetry context when it's scheduled:

```js
const boundJob = context.bind(context.active(), job)
```

Because the agent is the OpenTelemetry context manager, the bound job runs in the New Relic transaction that scheduled it, as a child of its `scheduleJob` segment.

### Comparing with `newrelic.instrument`

| `newrelic.instrument` example | This example |
| --- | --- |
| `newrelic.instrument({ absolutePath, moduleName, onRequire })` registers a hook that runs when the module is required | `instrumentation.js` requires the module and patches its prototype directly. Node.js caches modules, so `index.js` gets the patched class |
| `shim.record(proto, 'runJobs', ...)` returning a `RecorderSpec` with `name: 'runJobs'` | Wrap `runJobs` in `tracer.startActiveSpan('runJobs', ...)` and end the span when it returns |
| `shim.record(proto, 'scheduleJob', ...)` with `` name: `scheduleJob - ${job.name}` `` | Wrap `scheduleJob` in `` tracer.startActiveSpan(`scheduleJob - ${job.name}`, ...) `` |
| `callback: shim.LAST` binds the job to the transaction that scheduled it | `context.bind(context.active(), job)` |
| `onError` handler for instrumentation failures | Errors thrown by the original method are recorded on the span with `span.recordException` and `span.setStatus`, then re-thrown |
| No extra dependencies | `@opentelemetry/api` |

## Exploring Telemetry

1. After a few minutes, you should be able to see `job-queue` instrumented in New Relic. From the dashboard, navigate to 'APM & Services' and then select the 'Example OTel Job Queue App' entity.
2. Then select 'Distributed tracing'. You should see the trace groups `firstTransaction`, `secondTransaction`, and `thirdTransaction`. Inside these groups will be our custom instrumentation. Select any trace group and then select a single trace.
   These are background (non-web) transactions. If you look at them on the 'Transactions' page instead, change the transaction type from 'Web' to 'Non-web'; the page shows web transactions by default.
3. Under `firstTransaction` or `secondTransaction`, toggle 'Show in-process spans' and you will see `scheduleJob - firstJob` or `scheduleJob - secondJob`, with a `job.name` attribute. Under `thirdTransaction`, you will see `queue.runJobs` recorded as `runJobs`, with a `job.count` attribute.

## Description

This application consists of the following files:

* `index.js`: a simple app that uses our example module
* `job-queue.js`: an example module that provides a queue class that you can use to schedule and run jobs. It's the same module as in the [`newrelic.instrument` example](../instrument-api/instrument)
* `instrumentation.js`: all of the OpenTelemetry instrumentation is in here; the `npm start` command loads it after the agent and before `index.js`
* `newrelic.js`: a basic, sample New Relic configuration with the Hybrid Agent enabled
