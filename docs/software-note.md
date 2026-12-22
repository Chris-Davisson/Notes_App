---
layout: docs
summary: Configure a local client and check that it can reach the development server.
tags: [API, TypeScript]
---
# Local API client

Use this guide when setting up a new development machine. Replace the host, port and health endpoint with your service's values. If the server is already running, skip to [Configuration](#configuration).

## Quick start

:::step Start the server

From the project directory, run the development script defined in `package.json`. Leave the terminal open and check the port in the startup log.

:::

:::step Check the connection

In a second terminal, request `/health` using one of the examples below. Expect a status of `200` before connecting the client.

:::

:::tabs
```sh curl
curl -i http://localhost:3000/health
```
```js JavaScript
const result = await fetch("http://localhost:3000/health");
console.log(result.status);
```
```python Python
from urllib.request import urlopen

with urlopen("http://localhost:3000/health", timeout=5) as result:
    print(result.status)
```
:::

## Configuration

| Option | Default | Purpose |
| --- | --- | --- |
| `baseUrl` | `http://localhost:3000` | Points to the local service |
| `timeoutMs` | `5000` | Limits how long the client waits |

### Example request

```ts {5-6}: The request uses the configured host and cancels after five seconds.
const baseUrl = "http://localhost:3000";
const timeoutMs = 5000;

async function checkHealth(): Promise<number> {
  const response = await fetch(new URL("/health", baseUrl), {
    signal: AbortSignal.timeout(timeoutMs),
  });
  return response.status;
}
```

## API reference

:::api GET /health

This example endpoint accepts no parameters. It returns a JSON object with a single `status` field.

| HTTP status | Meaning |
| --- | --- |
| 200 | The service is ready |
| 503 | A dependency is unavailable |

```json
{ "status": "ready" }
```

:::

## Troubleshooting

:::details Connection refused

Check the port in the startup log. Update the client’s `baseUrl` to match it.

:::

:::details 404 response

Check whether the service mounts its routes under a prefix like `/api`.

:::

:::details Request timeout

Compare the request duration with the server log before raising the timeout.

:::
