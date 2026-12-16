/*
 * Copyright 2026 New Relic Corporation. All rights reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

'use strict'

// This is the file where we instrument our example module with the
// OpenTelemetry API. The New Relic agent must be loaded first (`-r newrelic`)
// so that it registers itself as the global OpenTelemetry tracer provider and
// context manager. The spans created here then become segments in the active
// New Relic transaction.

const { context, trace, SpanStatusCode } = require('@opentelemetry/api')
const Queue = require('./job-queue')

const tracer = trace.getTracer('job-queue-instrumentation', '1.0.0')

console.log('[OTEL] instrumenting job-queue')

// `newrelic.instrument` waited for the module to be required and then handed
// us a shim. Here we patch the module's prototype directly. Because Node.js
// caches modules, index.js gets the same, already patched, Queue class when it
// requires './job-queue'.
const proto = Queue.prototype
const originalScheduleJob = proto.scheduleJob
const originalRunJobs = proto.runJobs

// Replaces `shim.record(proto, 'scheduleJob', ...)` with `callback: shim.LAST`.
proto.scheduleJob = function scheduleJob(job) {
  const queue = this
  // startActiveSpan creates an INTERNAL span (the default kind) and makes it
  // the active span while the callback runs.
  return tracer.startActiveSpan(`scheduleJob - ${job.name}`, (span) => {
    span.setAttribute('job.name', job.name)
    try {
      // The job is stored now but runs later, when runJobs is called. Binding
      // it to the active context means it runs in the transaction that
      // scheduled it, not in whichever transaction calls runJobs. This is what
      // `callback: shim.LAST` did for us with the shim API.
      const boundJob = context.bind(context.active(), job)
      return originalScheduleJob.call(queue, boundJob)
    } catch (err) {
      span.recordException(err)
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message })
      throw err
    } finally {
      span.end()
    }
  })
}

// Replaces `shim.record(proto, 'runJobs', ...)`.
proto.runJobs = function runJobs() {
  const queue = this
  return tracer.startActiveSpan('runJobs', (span) => {
    span.setAttribute('job.count', queue.jobs.length)
    try {
      return originalRunJobs.call(queue)
    } catch (err) {
      span.recordException(err)
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message })
      throw err
    } finally {
      span.end()
    }
  })
}
