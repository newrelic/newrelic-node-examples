/*
 * Copyright 2026 New Relic Corporation. All rights reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

'use strict'

// This is the file where we instrument our web framework with the
// OpenTelemetry API. The New Relic agent must be loaded first (`-r newrelic`)
// so that it registers itself as the global OpenTelemetry tracer provider,
// context manager, and propagator.
//
// Each request is recorded as a SERVER span, which the agent turns into a web
// transaction. Middleware, route handlers, and view rendering are recorded as
// INTERNAL spans, which become segments in that transaction.

const { context, propagation, trace, SpanKind, SpanStatusCode } = require('@opentelemetry/api')
const { SimpleFramework } = require('./simple-framework')

const tracer = trace.getTracer('simple-framework-instrumentation', '1.0.0')

console.log('[OTEL] instrumenting simple-framework')

// `newrelic.instrumentWebframework` waited for the module to be required and
// then handed us a WebFrameworkShim. Here we patch the module's prototype
// directly. Because Node.js caches modules, index.js gets the same, already
// patched, SimpleFramework class when it requires './simple-framework'.
const proto = SimpleFramework.prototype
const originalHandleRequest = proto.handleRequest
const originalAll = proto.all
const originalGet = proto.get
const originalRender = proto.render

// Records each request as a SERVER span. With the shim API, the agent's `http`
// instrumentation started the transaction and the shim only named it. Here
// the SERVER span starts the transaction, so `newrelic.js` turns off the
// agent's `http` instrumentation.
proto.handleRequest = function handleRequest(req, res) {
  const framework = this
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)

  // If the request came from another instrumented service, continue its
  // distributed trace. The agent's propagator reads the `traceparent` and
  // `newrelic` headers.
  const parentContext = propagation.extract(context.active(), req.headers)

  const options = {
    kind: SpanKind.SERVER,
    // The agent picks a rule when the span starts, so the attributes it
    // matches on (`http.request.method` here) must be passed now, not added
    // later with `setAttribute`.
    attributes: {
      'http.request.method': req.method,
      'url.scheme': 'http',
      'url.path': url.pathname,
      // The agent builds the transaction URL from `url.scheme`,
      // `server.address`, `server.port`, `url.path`, and `url.query`, and
      // writes `unknown` for any that are missing. Always setting `url.query`,
      // even to an empty string, keeps `unknown` out of the URL.
      'url.query': url.search.slice(1),
      'server.address': url.hostname,
      'server.port': Number(url.port) || req.socket.localPort
    }
  }

  // The span is named after the method for now. The route handler below
  // renames it to `{method} {route}` once it knows which route matched.
  return tracer.startActiveSpan(req.method, options, parentContext, (span) => {
    // The response can finish after handleRequest returns, so end the span
    // (and the transaction) when the response closes.
    res.once('close', () => {
      span.setAttribute('http.response.status_code', res.statusCode)
      if (res.statusCode >= 500) {
        span.setStatus({ code: SpanStatusCode.ERROR })
      }
      span.end()
    })

    try {
      return originalHandleRequest.call(framework, req, res)
    } catch (err) {
      // The middleware or route handler span that threw has already recorded
      // the exception, and the agent reports an error for every `exception`
      // event on a span with an ERROR status. Only set the status here, so the
      // error isn't reported twice.
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message })
      throw err
    }
  })
}

// Replaces `shim.wrapMiddlewareMounter(proto, ['all'], ...)` and
// `shim.recordMiddleware`. `all` registers middleware that runs for every
// request.
proto.all = function all(middlewareFunction) {
  const name = middlewareFunction.name || '<anonymous>'
  return originalAll.call(this, wrapInSpan(middlewareFunction, `middleware - ${name}`, {
    'simple_framework.type': 'middleware',
    'simple_framework.name': name
  }))
}

// Replaces `shim.wrapMiddlewareMounter(proto, ['get'], { route: shim.FIRST })`.
// `get` registers the handler for one route.
proto.get = function get(path, handler) {
  const wrappedHandler = wrapInSpan(handler, `request handler - ${path}`, {
    'simple_framework.type': 'request_handler',
    'http.route': path
  })

  return originalGet.call(this, path, function routeHandler(req, res) {
    // The route handler runs inside the SERVER span, so the active span is the
    // request's SERVER span. Setting `http.route` on it names the transaction
    // `GET /api/users` instead of using the raw URL. This replaces the `route`
    // in the shim's MiddlewareSpec.
    const serverSpan = trace.getActiveSpan()
    if (serverSpan) {
      serverSpan.setAttribute('http.route', path)
      serverSpan.updateName(`${req.method} ${path}`)
    }
    return wrappedHandler.call(this, req, res)
  })
}

// Replaces `shim.recordRender(proto, 'render', ...)`.
proto.render = function render(viewName) {
  const framework = this
  return tracer.startActiveSpan(`render ${viewName}`, {
    attributes: { 'simple_framework.view': viewName }
  }, (span) => {
    try {
      return originalRender.call(framework, viewName)
    } catch (err) {
      recordError(span, err)
      throw err
    } finally {
      span.end()
    }
  })
}

// Wraps a middleware or route handler in an INTERNAL span. The agent names the
// segment and its metric after the span, so keep span names low-cardinality:
// use the route template, not the URL with IDs in it.
function wrapInSpan(fn, spanName, attributes) {
  return function wrapped(req, res) {
    const self = this
    return tracer.startActiveSpan(spanName, { attributes }, (span) => {
      try {
        return fn.call(self, req, res)
      } catch (err) {
        recordError(span, err)
        throw err
      } finally {
        span.end()
      }
    })
  }
}

// The agent reports an exception recorded on a span with an ERROR status as a
// transaction error. This replaces `shim.noticeError`.
function recordError(span, err) {
  span.recordException(err)
  span.setStatus({ code: SpanStatusCode.ERROR, message: err.message })
}
