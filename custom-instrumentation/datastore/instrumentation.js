/*
 * Copyright 2026 New Relic Corporation. All rights reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

'use strict'

// This is the file where we instrument our datastore with the OpenTelemetry
// API. The New Relic agent must be loaded first (`-r newrelic`) so that it
// registers itself as the global OpenTelemetry tracer provider and context
// manager. The CLIENT spans created here then become datastore segments in the
// active New Relic transaction.

const { trace, SpanKind, SpanStatusCode } = require('@opentelemetry/api')
const SimpleDatastore = require('./simple-datastore')

const tracer = trace.getTracer('simple-datastore-instrumentation', '1.0.0')

// This is the name of our datastore, as it appears in New Relic. It replaces
// `shim.setDatastore(moduleName)`.
const DB_SYSTEM = 'simple-datastore'

console.log(`[OTEL] instrumenting ${DB_SYSTEM}`)

// `newrelic.instrumentDatastore` waited for the module to be required and then
// handed us a DatastoreShim. Here we patch the module's prototype directly.
// Because Node.js caches modules, index.js gets the same, already patched,
// SimpleDatastore class when it requires './simple-datastore'.
const proto = SimpleDatastore.prototype
const originalExecute = proto.execute
const originalBatch = proto.batch

// Replaces `shim.recordQuery(proto, 'execute', ...)`.
proto.execute = function execute(query) {
  const datastore = this
  return recordQuery(datastore, 'execute', {
    // The agent parses this SQL to name the segment
    // (`Datastore/statement/simple-datastore/users/select`). This replaces
    // `query: shim.FIRST` in the QuerySpec.
    'db.query.text': query
  }, () => originalExecute.call(datastore, query))
}

// Replaces `shim.recordBatchQuery(proto, 'batch', ...)`.
proto.batch = function batch(queries) {
  const datastore = this
  return recordQuery(datastore, 'batch', {
    // OpenTelemetry records a batch as one span, with the queries joined by
    // `; ` and the number of queries in `db.operation.batch.size`. The agent
    // names the segment from the first query, just like `findBatchQueryArg`
    // did in the shim example.
    'db.query.text': queries.join('; '),
    'db.operation.batch.size': queries.length
  }, () => originalBatch.call(datastore, queries))
}

// Wraps a datastore call in a CLIENT span. `fn` returns a promise, so we end
// the span when it settles. This replaces `promise: true` in the QuerySpec.
function recordQuery(datastore, name, queryAttributes, fn) {
  const options = {
    // The span kind and the `db.*` and `server.*` attributes are what make the
    // agent record this span as a datastore query instead of a generic
    // segment. The agent picks a rule when the span starts, so these
    // attributes must be passed here, not added later with `setAttribute`.
    kind: SpanKind.CLIENT,
    attributes: {
      ...getInstanceAttributes(datastore),
      ...queryAttributes
    }
  }

  return tracer.startActiveSpan(name, options, async (span) => {
    try {
      return await fn()
    } catch (err) {
      span.recordException(err)
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message })
      throw err
    } finally {
      span.end()
    }
  })
}

// Replaces `getInstanceParameters` and `DatastoreParameters` in the shim
// example. `db.system.name`, `server.address`, and `server.port` are required:
// without them, the agent records the span as an external call instead of a
// datastore query.
function getInstanceAttributes(datastore) {
  const attributes = {
    'db.system.name': DB_SYSTEM,
    'server.address': datastore.host,
    // `server.port` is an integer in the semantic conventions, but index.js
    // may pass the port as a string from the environment.
    'server.port': Number(datastore.port)
  }
  // `db.namespace` is optional, so only set it when the datastore has one.
  if (datastore.database) {
    attributes['db.namespace'] = datastore.database
  }
  return attributes
}
