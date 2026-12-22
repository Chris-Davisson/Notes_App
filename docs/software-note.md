---
layout: docs
summary: Configure a local client and check that it can reach the development server.
tags: [API, TypeScript]
---
# Local API client

Use this example when setting up a new development machine. Replace the host, port and health endpoint with the ones your service uses.

## Quick start

Start the development server, then check its health endpoint from a second terminal.

```sh
curl -i http://localhost:3000/health
```

Expect an HTTP `200` response before connecting the client.

## Configuration

| Option | Default | Purpose |
| --- | --- | --- |
| `baseUrl` | `http://localhost:3000` | Points to the local service |
| `timeoutMs` | `5000` | Limits how long the client waits |

### Example request

```ts
const baseUrl = "http://localhost:3000";
const timeoutMs = 5000;

async function checkHealth(): Promise<number> {
  const response = await fetch(new URL("/health", baseUrl), {
    signal: AbortSignal.timeout(timeoutMs),
  });
  return response.status;
}
```

## Troubleshooting

- **Connection refused** — Check the port in the server startup log.
- **404** — Check whether the service mounts its routes under a prefix like `/api`.
- **Timeout** — Compare the request duration with the server log before raising the limit.
