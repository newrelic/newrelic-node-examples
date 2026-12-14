/*
 * Copyright 2026 New Relic Corporation. All rights reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

'use strict'

// New Relic does not instrument @openai/agents, so we use the OpenTelemetry
// community instrumentation instead. With `opentelemetry.enabled`, the New Relic
// agent registers itself as the global OTel tracer provider, so every span this
// instrumentation emits is picked up by the Hybrid Agent.
//
// Load order matters: `-r newrelic` first, then `-r` this file, then the app.

const { registerInstrumentations } = require('@opentelemetry/instrumentation')
const { OpenAIAgentsInstrumentation } = require('@opentelemetry/instrumentation-openai-agents')

registerInstrumentations({
  instrumentations: [
    new OpenAIAgentsInstrumentation({
      // Send the SDK's traces to New Relic only, instead of also to OpenAI's Traces dashboard.
      disableOpenAITraceExport: true
    })
  ]
})
