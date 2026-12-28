/*
 * Copyright 2026 New Relic Corporation. All rights reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

'use strict'

// This is the file where we instrument our messaging library with the
// OpenTelemetry API. The New Relic agent must be loaded first (`-r newrelic`)
// so that it registers itself as the global OpenTelemetry tracer provider and
// context manager.
//
// - Publishing a message is a PRODUCER span, which becomes a message broker
//   segment in the active transaction.
// - Getting a message is a CONSUMER span, which becomes a segment in the
//   active transaction.
// - Each message delivered to a subscriber is a CONSUMER span started outside
//   of any transaction, which becomes its own message transaction.
// - Purging a queue is an INTERNAL span, which becomes a generic segment.

const { context, trace, SpanKind, SpanStatusCode } = require('@opentelemetry/api')
const { Client } = require('./nifty-messages')

const tracer = trace.getTracer('nifty-messages-instrumentation', '1.0.0')

// This is the name of our messaging library, as it appears in New Relic. It
// replaces `shim.setLibrary('nifty-messages')`.
const MESSAGING_SYSTEM = 'nifty-messages'

// This file is loaded before the app starts any transactions, so the active
// context here has no transaction in it. Subscribed messages are processed in
// this context, so that each one starts a new transaction. See `subscribe`
// below for why.
const NO_TRANSACTION_CONTEXT = context.active()

console.log(`[OTEL] instrumenting ${MESSAGING_SYSTEM}`)

// `newrelic.instrumentMessages` waited for the module to be required and then
// handed us a MessageShim. Here we patch the module's prototype directly.
// Because Node.js caches modules, index.js gets the same, already patched,
// Client class when it requires './nifty-messages'.
const proto = Client.prototype
const originalPublish = proto.publish
const originalGetMessage = proto.getMessage
const originalSubscribe = proto.subscribe
const originalPurge = proto.purge

// Replaces `shim.recordProduce(proto, 'publish', ...)`.
proto.publish = function publish(queueName, msg, cb) {
  const client = this
  return withCallbackSpan(`publish ${queueName}`, {
    // The span kind and the `messaging.*` attributes are what make the agent
    // record this span as a message broker segment named
    // `MessageBroker/nifty-messages/publish/Produce/Named/main`. The agent
    // picks a rule when the span starts, so these attributes must be passed
    // here, not added later with `setAttribute`.
    kind: SpanKind.PRODUCER,
    attributes: messagingAttributes(queueName, 'publish', 'send')
  }, cb, (wrappedCb) => originalPublish.call(client, queueName, msg, wrappedCb))
}

// Replaces `shim.recordConsume(proto, 'getMessage', ...)`.
proto.getMessage = function getMessage(queueName, cb) {
  const client = this
  // The semantic conventions use the CLIENT kind for pulling a message, but
  // the agent records CLIENT spans without HTTP or database attributes as
  // `External/unknown`. A CONSUMER span started inside a transaction, like
  // the `/` route in index.js, becomes a segment in that transaction instead.
  return withCallbackSpan(`receive ${queueName}`, {
    kind: SpanKind.CONSUMER,
    attributes: messagingAttributes(queueName, 'receive', 'receive')
  }, cb, (wrappedCb) => originalGetMessage.call(client, queueName, wrappedCb))
}

// Replaces `shim.recordSubscribedConsume(proto, 'subscribe', ...)`. We don't
// record the call to `subscribe` itself, only each message it delivers.
proto.subscribe = function subscribe(queueName, cb, handler) {
  return originalSubscribe.call(this, queueName, cb, function consumeMessage(message) {
    const self = this
    // Nifty Messages delivers a message to its subscribers from inside
    // `publish`, so this function runs inside the transaction that published
    // the message. The agent only starts a transaction for a CONSUMER span
    // when no transaction is active, and it checks the active context, not a
    // context passed to `startActiveSpan`. So we run the span in a context
    // with no transaction in it. This replaces what `recordSubscribedConsume`
    // did for us: start a new message transaction for each message.
    return context.with(NO_TRANSACTION_CONTEXT, () => tracer.startActiveSpan(`process ${message.queueName}`, {
      kind: SpanKind.CONSUMER,
      // The agent names the transaction
      // `OtherTransaction/Message/nifty-messages/process/Named/main` from
      // these attributes.
      attributes: messagingAttributes(message.queueName, 'process', 'process')
    }, (span) => {
      try {
        return handler.call(self, message)
      } catch (err) {
        recordError(span, err)
        throw err
      } finally {
        // Ending the CONSUMER span ends the transaction it started.
        span.end()
      }
    }))
  })
}

// Replaces `shim.recordPurgeQueue(proto, 'purge', ...)`. The semantic
// conventions don't have a purge operation, and the agent has no rule for
// one, so this is an INTERNAL span, which becomes a generic segment named
// `purge main`.
proto.purge = function purge(queueName, cb) {
  const client = this
  return withCallbackSpan(`purge ${queueName}`, {
    attributes: messagingAttributes(queueName, 'purge')
  }, cb, (wrappedCb) => originalPurge.call(client, queueName, wrappedCb))
}

// Starts a span, calls `fn` with a wrapped callback, and ends the span when
// the callback is called. This replaces `callback: shim.LAST` in the
// MessageSpec. If the callback is called with an error, the error is recorded
// on the span.
function withCallbackSpan(name, options, cb, fn) {
  // The callback runs in the context the method was called in, not inside
  // the span, just like a callback bound with `shim.LAST`.
  const callerContext = context.active()
  return tracer.startActiveSpan(name, options, (span) => {
    let ended = false
    function wrappedCb(err, ...args) {
      if (!ended) {
        ended = true
        if (err) {
          recordError(span, err)
        }
        span.end()
      }
      return context.with(callerContext, cb, this, err, ...args)
    }

    try {
      return fn(wrappedCb)
    } catch (err) {
      if (!ended) {
        ended = true
        recordError(span, err)
        span.end()
      }
      throw err
    }
  })
}

// The attributes the agent needs to recognize a messaging span. These replace
// `destinationName` and `destinationType` in the MessageSpec. Nifty Messages
// only has queues, so there's no attribute for the destination type.
function messagingAttributes(queueName, operationName, operationType) {
  const attributes = {
    'messaging.system': MESSAGING_SYSTEM,
    'messaging.destination.name': queueName,
    'messaging.operation.name': operationName
  }
  if (operationType) {
    attributes['messaging.operation.type'] = operationType
  }
  return attributes
}

// The agent reports an exception recorded on a span with an ERROR status as a
// transaction error.
function recordError(span, err) {
  span.recordException(err)
  span.setStatus({ code: SpanStatusCode.ERROR, message: err.message })
}
