# Instrumenting a web framework with the OpenTelemetry API

This example application shows you how to instrument a web framework that New Relic doesn't support by using the [OpenTelemetry tracing API](https://opentelemetry.io/docs/languages/js/instrumentation/) with the New Relic [Hybrid Agent](../../hybrid-agent). We instrument a hypothetical web framework called Simple Framework (`simple-framework.js`), which has routing, middleware, and view rendering like Express or Restify.

This example replaces the [`newrelic.instrumentWebframework` example](../instrument-api/instrument-webframework), which instruments the same framework with the `newrelic.instrumentWebframework` and `WebFrameworkShim` APIs. The `instrument*` APIs are planned for deprecation in Node.js agent v15 or later.

## Getting Started

1. Clone or fork this repository.
2. Navigate to this example's sub directory.
   ```
   cd newrelic-node-examples/custom-instrumentation/web-framework
   ```
3. Install dependencies and run application.
   ```
   npm install
   cp env.sample .env
   # Fill out `NEW_RELIC_LICENSE_KEY` in .env and save
   # Start the application
   npm start
   ```
   You should see `[OTEL] instrumenting simple-framework` and `Server listening on port 3000` in the console.
4. Make requests to the application.
   ```
   # Fetch users
   curl http://localhost:3000/api/users

   # Fetch homepage
   curl http://localhost:3000/home
   ```

## How it works

`npm start` runs:

```sh
node -r newrelic -r ./instrumentation.js --env-file .env index.js
```

1. `-r newrelic` loads the agent first. Because `opentelemetry.enabled` is `true` in [newrelic.js](./newrelic.js), the agent registers itself as the global OpenTelemetry tracer provider, context manager, and propagator.
2. `-r ./instrumentation.js` patches `SimpleFramework.prototype` so that each request is recorded as a `SERVER` span, and each middleware, route handler, and view render is recorded as an `INTERNAL` span inside it.
3. [index.js](./index.js) registers an authentication middleware and two routes, and starts the server. It's the same app as in the shim example.

### Starting the transaction

With the shim API, the agent's `http` instrumentation started a transaction for each request, and the framework instrumentation named it. With the OpenTelemetry API, the framework's `SERVER` span starts the transaction. If a transaction is already active when a `SERVER` span starts, the agent records the span as a plain segment in that transaction instead, and the span can't name it. So [newrelic.js](./newrelic.js) turns off the agent's `http` instrumentation:

```js
instrumentation: {
  http: { enabled: false }
}
```

This also turns off the agent's instrumentation of outgoing `http` and `https` requests. If your app makes outgoing requests, record them with an OpenTelemetry instrumentation such as [`@opentelemetry/instrumentation-http`](https://www.npmjs.com/package/@opentelemetry/instrumentation-http), as in the [Hybrid Agent web app example](../../hybrid-agent/webapp).

The agent records a span as a web transaction when it has the `SERVER` span kind and an `http.request.method` attribute. The agent picks how to record a span when the span starts, so `handleRequest` passes these in the options to `startActiveSpan`, not later with `span.setAttribute`:

```js
tracer.startActiveSpan(req.method, {
  kind: SpanKind.SERVER,
  attributes: {
    'http.request.method': req.method,
    'url.scheme': 'http',
    'url.path': url.pathname,
    'url.query': url.search.slice(1),
    'server.address': url.hostname,
    'server.port': Number(url.port) || req.socket.localPort
  }
}, parentContext, (span) => { /* ... */ })
```

The agent builds the transaction's URL from `url.scheme`, `server.address`, `server.port`, `url.path`, and `url.query`, and writes `unknown` in place of any that are missing. For example, without `url.query`, a request to `/api/users` is recorded with the URL `/api/usersunknown`. The example always sets `url.query`, using an empty string when the request has no query string.

The transaction ends when the `SERVER` span ends. The response can finish after `handleRequest` returns, so the span ends when the response emits `close`, after setting `http.response.status_code`.

### Naming the transaction

The agent names the transaction from the `http.request.method` and `http.route` attributes on the `SERVER` span. The route is only known once Simple Framework has matched the request, so the instrumentation for `get` sets it when the route handler runs:

```js
const serverSpan = trace.getActiveSpan()
serverSpan.setAttribute('http.route', path)
serverSpan.updateName(`${req.method} ${path}`)
```

The agent reads `http.route` when the span ends, so setting it after the span starts works. A request to `/api/users` creates the transaction `WebTransaction/WebFrameworkUri//GET/api/users`.

`http.route` must be the route template, such as `/users/:id`, and never the URL with IDs in it. Otherwise every request gets its own transaction name. See [Metric grouping issues](https://docs.newrelic.com/docs/agents/manage-apm-agents/troubleshooting/metric-grouping-issues).

A request that doesn't match a route, such as `/missing`, has no `http.route`, so the agent names the transaction from the URL path instead: `WebTransaction/WebFrameworkUri//GET/missing`. If your app gets requests for many different unmatched URLs, each one gets its own transaction name. You can group them with [transaction naming rules](https://docs.newrelic.com/docs/apm/agents/nodejs-agent/installation-configuration/nodejs-agent-configuration/).

### Middleware, route handlers, and views

The instrumentation wraps each function passed to `all` and `get` in an `INTERNAL` span, and wraps `render` in one too. The agent records each `INTERNAL` span as a segment, and records a metric named after the segment. These are named:

* `middleware - authenticateMiddleware` for middleware registered with `all`
* `request handler - /api/users` and `request handler - /home` for route handlers registered with `get`
* `render home` for `server.render('home')`

Because the span name becomes a metric name, keep span names low-cardinality, just like `http.route`.

### Distributed tracing

The agent's `http` instrumentation used to read the distributed tracing headers on incoming requests. Now that it's off, `handleRequest` reads them with the OpenTelemetry propagation API and starts the `SERVER` span in the extracted context:

```js
const parentContext = propagation.extract(context.active(), req.headers)
```

Because the agent is the global propagator, this reads both the W3C `traceparent` header and the New Relic `newrelic` header. A request from another instrumented service joins its distributed trace.

### Errors

If a middleware, route handler, or render throws, its span records the exception with `span.recordException` and sets an `ERROR` status. The agent reports every recorded exception on a span with an `ERROR` status as an error on the transaction. The `SERVER` span only sets its status, so the error isn't reported twice. If your framework lets the app handle an error, for example with error-handling middleware, don't record the exception, and it won't be reported.

### Comparing with `newrelic.instrumentWebframework`

| `newrelic.instrumentWebframework` example | This example |
| --- | --- |
| `newrelic.instrumentWebframework({ absolutePath, moduleName, onRequire })` registers a hook that runs when the module is required | `instrumentation.js` requires the module and patches its prototype directly. Node.js caches modules, so `index.js` gets the patched class |
| The agent's `http` instrumentation starts the transaction | A `SERVER` span in `handleRequest` starts the transaction, and `newrelic.js` turns off the agent's `http` instrumentation |
| `shim.setFramework('mySimpleFramework')` | No equivalent. The framework name isn't part of the transaction or segment names |
| `shim.wrapMiddlewareMounter(proto, ['all', 'get'], { route: shim.FIRST, ... })` | Wrap `all` and `get`, and wrap each function passed to them |
| `shim.recordMiddleware` with a `MiddlewareSpec` | An `INTERNAL` span around each middleware and route handler |
| The `route` in the `MiddlewareSpec` names the transaction | The route handler sets `http.route` on the `SERVER` span |
| `shim.recordRender` records a `View/home/Rendering` metric | An `INTERNAL` span named `render home`, which records a `render home` metric |
| `shim.noticeError` and `shim.errorHandled` | `span.recordException` and `span.setStatus` on the span that threw. Don't record errors the app handles |
| The agent's `http` instrumentation reads distributed tracing headers | `propagation.extract(context.active(), req.headers)` |
| No extra dependencies | `@opentelemetry/api` |

## Exploring Telemetry

1. After making requests to the application, wait a few minutes and go to New Relic. Select 'APM & Services', then the 'Example OTel Web Framework App' entity.
2. Select 'Transactions'. You should see a transaction for each route, named from the method and `http.route`: `/GET/api/users` and `/GET/home`.
3. Select 'Distributed tracing', then a trace for `/GET/home`. Toggle 'Show in-process spans', and you should see `middleware - authenticateMiddleware` and `request handler - /home` under the root span, and `render home` under `request handler - /home`.

## Description

This application consists of the following files:

* `index.js`: a simple app that uses the simple framework. It's the same app as in the [`newrelic.instrumentWebframework` example](../instrument-api/instrument-webframework)
* `simple-framework.js` and `lib/`: a web framework called Simple Framework with basic routing, middleware, and view rendering. It's the same module as in the [`newrelic.instrumentWebframework` example](../instrument-api/instrument-webframework)
* `instrumentation.js`: all of the OpenTelemetry instrumentation is in here; the `npm start` command loads it after the agent and before `index.js`
* `newrelic.js`: a basic, sample New Relic configuration with the Hybrid Agent enabled and the agent's `http` instrumentation turned off
