# OpenAI Example App with the Hybrid Agent

This example app showcases a simple OpenAI chatbot that can handoff weather queries to a weather agent with a single weather tool. It is instrumented by New Relic's Node.js agent's Hybrid Agent feature, which utilizes OpenTelemetry APIs to create telemetry data.

## How to Run

```Shell
npm i
cp env.sample .env
# Fill out NEW_RELIC_LICENSE_KEY and OPENAI_API_KEY
# The other required environment variables for Hybrid Agent are already set for you
npm start
```

### Prompting

The chat session will be started by the 'Basic test agent'. To trigger the handoff to the 'Weather Agent', ask 'What is the weather in Tokyo?'. The 'Weather Agent' will always say that the weather is any city is sunny.

## Instrumentation

New Relic does not instrument `@openai/agents`, so this app uses the OpenTelemetry community package [`@opentelemetry/instrumentation-openai-agents`](https://www.npmjs.com/package/@opentelemetry/instrumentation-openai-agents). With `NEW_RELIC_OPENTELEMETRY_ENABLED=true`, the New Relic agent registers itself as the global OpenTelemetry tracer provider, so the Hybrid Agent picks up every span that instrumentation emits.

- [otel-instrumentation.js](./otel-instrumentation.js) registers the instrumentation. It is preloaded after the agent: `node -r newrelic -r ./otel-instrumentation.js chat.js`.
- `disableOpenAITraceExport: true` replaces the Agents SDK's built-in exporter, so its traces go to New Relic instead of OpenAI's Traces dashboard.
- The OpenTelemetry instrumentation emits `INTERNAL` spans only, which do not start a transaction. [chat.js](./chat.js) wraps each chat turn in `newrelic.startBackgroundTransaction`, so each turn is recorded as an `OtherTransaction/OpenAIAgents/chat-turn` transaction.
- The model calls (`openai` `responses.create`) are still instrumented by New Relic's AI Monitoring, which records `LlmChatCompletionSummary` and `LlmChatCompletionMessage` events.

Each chat turn contains:

| Source                                                           | Span / segment                                                                     |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| New Relic API                                                    | `OtherTransaction/OpenAIAgents/chat-turn`                                        |
| OpenTelemetry (`@opentelemetry/instrumentation-openai-agents`) | `openai.agents.run`, `invoke_agent <agent name>`, `execute_tool <tool name>` |
| New Relic AI Monitoring (`openai`)                             | `Llm/completion/OpenAI/create`                                                   |

Set `OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT=true` to capture tool call arguments and results (`gen_ai.tool.call.arguments`, `gen_ai.tool.call.result`) on the `execute_tool` spans.

### AI Traces in the New Relic UI

1. Go to your entity in the 'APM & Services' view on New Relic. This example app defaults to the name `openai-agents-example`.
2. Click on AI Monitoring > AI Traces and select a trace.
3. You will be able to see details about that particular AI trace, with OpenTelemetry spans (synthesized by our Hybrid Agent functionality) and the Node agent's NR-specific AI spans (prefixed with `Llm`): ![example-ai-trace](image/README/example-ai-trace.png)
