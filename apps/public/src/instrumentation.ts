// Runs once when the server starts, before the first request: a wrong environment stops the start
// (exit 78), not the first visitor's page.
export async function register(): Promise<void> {
  const { siteEnv } = await import("./server/env.ts");
  const { trackPeer } = await import("./server/peer.ts");
  await siteEnv();
  trackPeer();
}
