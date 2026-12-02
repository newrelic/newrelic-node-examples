# OpenAI Example App with the Hybrid Agent

This example app illustrates a simple OpenAI chatbot that can handoff weather queries to a weather agent with weather tools. It is instrumented by New Relic's Node.js agent's Hybrid Agent feature, which utilizes OpenTelemetry instrumentation to create telemetry data.

## How to Run

```Shell
npm i
cp env.sample .env
# Fill out NEW_RELIC_LICENSE_KEY and OPENAI_API_KEY
# The other required environment variables for Hybrid Agent are already set for you
npm start
```
