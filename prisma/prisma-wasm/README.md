This is an example of an instrumented Prisma app, originally based on
code from
https://github.com/prisma/prisma-examples/tree/latest/javascript/rest-express

This app uses Prisma 6 and the New Relic agent's built-in Prisma
instrumentation, which reads the datasource from the Prisma schema with
`@prisma/prisma-fmt-wasm`. The agent supports this for `@prisma/client`
versions 5 and 6. For Prisma 7, see the [prisma-7-js](../prisma-7-js) example.

Get it running:

1. Copy sample.env to .env
2. Edit .env to add your New Relic ingest key, and any other desired changes.
3. Start with `docker compose up -d`.
4. Use script on container to make requests to application: `docker exec -i prisma-wasm-app-1 bash -c './make-requests.sh'` 
5. Stop the app with `docker compose down`.
