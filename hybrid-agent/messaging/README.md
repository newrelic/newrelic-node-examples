# Hybrid Agent AMQP Example Application

This is an example app that uses the [New Relic agent](https://github.com/newrelic/node-newrelic) as a [Hybrid Agent](../README.md) with AMQP (`rabbitmq`).

## Setup

**Note**: This is used to demonstrate behavior of the New Relic Node.js agent with the Hybrid Agent enabled.

Requirements:

+ Node.js >= 20.6.0

```sh
npm install
cp env-p.sample .env-p # Producer env vars
cp env-c.sample .env-c # Consumer env vars
# Fill out `NEW_RELIC_LICENSE_KEY`
docker compose up -d
npm run start # Start consumer
npm run produce # Run producer a few times
```

## Exploring Telemetry

More to come later...
