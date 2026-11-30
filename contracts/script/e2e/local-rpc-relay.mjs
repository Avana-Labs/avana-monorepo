// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Keeps local wallets on port 8545 while the rehearsal's Anvil runs on port 8546.
import http from "node:http";

const upstreamAgent = new http.Agent({ keepAlive: true, maxSockets: 128, maxFreeSockets: 128 });
const server = http.createServer((request, response) => {
  const upstream = http.request({
    hostname: "127.0.0.1",
    port: 8546,
    path: request.url,
    method: request.method,
    headers: { ...request.headers, host: "127.0.0.1:8546" },
    agent: upstreamAgent,
  }, (result) => {
    response.writeHead(result.statusCode ?? 502, result.headers);
    result.pipe(response);
    result.on("error", () => response.destroy());
  });
  upstream.on("error", () => {
    if (response.destroyed) return;
    if (!response.headersSent) response.writeHead(502, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "Local Anvil is unavailable" }));
  });
  request.on("aborted", () => upstream.destroy());
  response.on("close", () => { if (!response.writableFinished) upstream.destroy(); });
  request.pipe(upstream);
});
server.keepAliveTimeout = 60_000;
server.headersTimeout = 65_000;
server.listen({ port: 8545, host: "127.0.0.1", backlog: 4096 }, () => console.log("Local Anvil RPC relay ready"));
