## `instrument*` API Examples (deprecated)

> [!WARNING]
> We are planning to deprecate the `newrelic.instrument*` APIs (`instrument`, `instrumentDatastore`, `instrumentWebframework`, `instrumentMessages`, and `instrumentConglomerate`) in Node.js agent v15 or later. These examples are kept for reference. For new instrumentation, use the OpenTelemetry API with the [Hybrid Agent](../../hybrid-agent) instead.

Each example below has a replacement in [custom-instrumentation](..) that instruments the same example library with the OpenTelemetry API:

| Example | API | Replacement |
| --- | --- | --- |
| [instrument](./instrument) | [newrelic.instrument](https://newrelic.github.io/node-newrelic/API.html#instrument) and the [shim API](https://newrelic.github.io/node-newrelic/Shim.html), instrumenting a simple job queue | [Job Queue](../job-queue) |
| [instrument-datastore](./instrument-datastore) | [newrelic.instrumentDatastore](https://newrelic.github.io/node-newrelic/API.html#instrumentDatastore) and the [datastore shim API](https://newrelic.github.io/node-newrelic/DatastoreShim.html), instrumenting a toy datastore called Simple Datastore | [Datastore](../datastore) |
| [instrument-webframework](./instrument-webframework) | [newrelic.instrumentWebframework](https://newrelic.github.io/node-newrelic/API.html#instrumentWebframework) and the [WebFramework shim API](https://newrelic.github.io/node-newrelic/WebFrameworkShim.html), instrumenting a hypothetical web framework | [Web Framework](../web-framework) |
| [instrument-messages](./instrument-messages) | [newrelic.instrumentMessages](https://newrelic.github.io/node-newrelic/API.html#instrumentMessages) and the [messaging shim API](https://newrelic.github.io/node-newrelic/MessageShim.html), instrumenting a toy messaging library called Nifty Messages | [Messaging](../messaging) |

There is no example for `instrumentConglomerate`. See [Choosing a span kind](../README.md#choosing-a-span-kind) for how to replace it.

## Adding Custom Instrumentation to the New Relic Agent

Calling `require('newrelic')` will return an API object, which contains the following methods for registering custom instrumentation:

* instrument
* instrumentDatastore
* instrumentWebframework
* instrumentMessages

These methods are used to tell the New Relic agent to use the provided instrumentation function when the specified module is loaded by Node. It is critically important that we register our instrumentation *before* the module is loaded anywhere. For example:

```js
var newrelic = require('newrelic')
newrelic.instrument('my-module', instrumentMyModule)
var myModule = require('my-module')
```

All four methods have the same signature. The difference between them is in what type of shim they provide when the instrumentation function is called. The `instrument` method provides only the base [shim](https://newrelic.github.io/node-newrelic/Shim.html), while `instrumentDatastore`, `instrumentWebframework`, and `instrumentMessages` provide shims specific to the type of instrumentation ([DatastoreShim](https://newrelic.github.io/node-newrelic/DatastoreShim.html), [WebFrameworkShim](https://newrelic.github.io/node-newrelic/WebFrameworkShim.html), and [MessageShim](https://newrelic.github.io/node-newrelic/MessageShim.html) respectively).

The `instrument` call could have also been written using named parameters like this:

```js
newrelic.instrument({
  moduleName: 'my-module',
  onRequire: instrumentMyModule
})
```

This call is equivalent to the first one, it just depends on your preferred style.

### Handling Errors

While debugging your instrumentation it can be useful to get a handle on any errors happening within it. Normally, the agent swallows errors and disables the instrumentation. In order to get the error for your debugging purposes you can provide a third argument to `instrument` that receives the error.

```js
newrelic.instrument({
  moduleName: 'my-module',
  onRequire: instrumentMyCustomModule,
  onError: function myErrorHandler(err) {
    // Uh oh! Our instrumentation failed, let's see why:
    console.error(err.message, err.stack)

    // Let's kill the application when debugging so we don't miss it.
    process.exit(1)
  }
})
```
