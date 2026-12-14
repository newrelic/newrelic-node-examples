/*
 * Copyright 2026 New Relic Corporation. All rights reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

'use strict'

// Adapted for JS from: https://github.com/openai/openai-agents-js/blob/main/examples/basic/chat.ts

const { Agent, run, tool, user } = require('@openai/agents')
// eslint-disable-next-line n/no-unsupported-features/node-builtins
const { createInterface } = require('node:readline/promises')
const newrelic = require('newrelic')
const { z } = require('zod')

const autoMode = process.env.EXAMPLES_INTERACTIVE_MODE === 'auto'

async function ask(prompt, fallback) {
  if (autoMode) return fallback
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const message = await rl.question(prompt)
  rl.close()
  return message
}

const getWeatherTool = tool({
  name: 'get_weather',
  description: 'Get the weather for a given city',
  parameters: z.object({
    city: z.string(),
  }),
  execute: async (input) => `The weather in ${input.city} is sunny`,
})

const weatherAgent = new Agent({
  name: 'Weather Agent',
  instructions:
    'You answer weather questions. Always call get_weather before answering.',
  handoffDescription: 'Knows everything about the weather but nothing else.',
  modelSettings: {
    toolChoice: 'required',
  },
  tools: [getWeatherTool],
})

const agent = new Agent({
  name: 'Basic test agent',
  instructions:
    'You are a basic agent. Hand off weather questions to the Weather Agent instead of answering them yourself.',
  handoffDescription: 'An expert on everything but the weather.',
  handoffs: [weatherAgent],
})

weatherAgent.handoffs.push(agent)

let history = []
let latestAgent = agent

async function main() {
  console.log('Type exit() to leave')
  while (true) {
    const message = await ask('> ', 'What is the weather in Tokyo?')
    if (message === 'exit()') {
      return
    }
    history.push(user(message))
    // The OTel spans from @openai/agents are all INTERNAL, so they need an
    // active transaction to attach to. Record each chat turn as one.
    const result = await newrelic.startBackgroundTransaction(
      'chat-turn',
      'OpenAIAgents',
      () => run(latestAgent, history)
    )
    const outputAgent = result.lastAgent ?? latestAgent

    console.log(`[${outputAgent.name}] ${result.finalOutput}`)

    if (result.lastAgent) {
      latestAgent = result.lastAgent
    }
    history = result.history
    if (autoMode) return // single turn in auto mode
  }
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  // Short-lived CLI: flush pending telemetry to New Relic before exiting.
  .finally(() => newrelic.shutdown({ collectPendingData: true }))
