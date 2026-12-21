/*
 * Copyright 2026 New Relic Corporation. All rights reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

'use strict'

/**
 * New Relic agent configuration.
 *
 * See lib/config/default.js in the agent distribution for a more complete
 * description of configuration variables and their potential values.
 */

exports.config = {
  app_name: ['Example OTel Web Framework App'],
  logging: {
    /**
     * Level at which to log. 'trace' is most useful to New Relic when diagnosing
     * issues with the agent, 'info' and higher will impose the least overhead on
     * production applications.
     */
    level: 'trace'
  },
  /**
   * Turns off the agent's `http` instrumentation. Otherwise the agent starts a
   * transaction for each request before Simple Framework runs, and the SERVER
   * span from instrumentation.js is recorded as a plain segment inside it,
   * instead of starting and naming the transaction.
   *
   * This also turns off the agent's instrumentation of outgoing `http` and
   * `https` requests.
   */
  instrumentation: {
    http: {
      enabled: false
    }
  },
  /**
   * Enables the Hybrid Agent. The agent registers itself as the global
   * OpenTelemetry tracer provider, so spans created with `@opentelemetry/api`
   * become New Relic transactions and segments.
   */
  opentelemetry: {
    enabled: true,
    traces: {
      enabled: true
    }
  },
}
