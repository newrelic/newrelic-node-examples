# Basic NestJS Example

This is an example of an instrumented NestJS app, using Prisma and Winston.

## How to Run

Get it running:

1. Copy `sample.env` to `.env` e.g. `cp sample.env .env`.
2. Edit `.env` to add your New Relic ingest key, and any other desired changes.
3. Start with `docker-compose up --build`.

## Instrumentation

1. Navigate to your entity in the APM & Services tab on your New Relic account.
2. Select 'Transactions', then select a transaction group, and finally select a singular transaction trace. See below for an example of a `WebTransaction/Expressjs/POST//user` trace.
   ![1798555580341](image/README/1798555580341.png)
