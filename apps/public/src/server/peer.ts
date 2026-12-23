// The socket's address for the rate limit when no proxy stands in front of the site (owner, 23 Dec
// 2026; R1-D-541). Next.js gives a route no socket, and fills a missing `X-Forwarded-For` with the
// socket's address, which hides that no proxy sent one. Node publishes each request on a
// diagnostics channel before any handler sees it: the address goes into a header of our own, always
// overwritten there, so a visitor cannot send it; and a missing `X-Forwarded-For` becomes empty.
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import type { IncomingMessage } from "node:http";

export const PEER_HEADER = "x-infrabyx-peer";
const CHANNEL = "http.server.request.start";
// Next.js bundles the start-up hook and the routes apart, so the mark is kept on the process.
const TRACKED = Symbol.for("infrabyx.public.peer-tracked");
const mark = globalThis as { [TRACKED]?: boolean };

function onRequest(message: unknown): void {
  const { request } = message as { request: IncomingMessage };
  request.headers[PEER_HEADER] = request.socket.remoteAddress ?? "";
  request.headers["x-forwarded-for"] ??= "";
}

/** Called once at start-up (`instrumentation.ts`); returns the undo, for tests. */
export function trackPeer(): () => void {
  if (!mark[TRACKED]) subscribe(CHANNEL, onRequest);
  mark[TRACKED] = true;
  return () => {
    unsubscribe(CHANNEL, onRequest);
    mark[TRACKED] = false;
  };
}

/** The socket's address, or `null` while requests are not tracked (the header is then the visitor's). */
export const socketPeer = (req: Request): string | null =>
  mark[TRACKED] ? req.headers.get(PEER_HEADER) : null;
