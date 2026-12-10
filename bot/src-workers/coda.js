// Eleanor's Coda weapon stock in the Höllvania Central Mall rotates every
// 4 days at 00:00 UTC. The rotation was restarted when Update 42 released on
// 2026-03-25, with Batch B (including Coda Bubonico) available immediately.
const ANCHOR_MS = Date.parse("2026-03-25T00:00:00.000Z");
const PERIOD_MS = 4 * 24 * 60 * 60 * 1000;

export const CODA_BATCHES = Object.freeze({
  A: [
    "Coda Catabolyst",
    "Coda Hema",
    "Coda Motovore",
    "Coda Mire",
    "Coda Pox",
    "Coda Sporothrix",
    "Dual Coda Torxica"
  ],
  B: [
    "Coda Bassocyst",
    "Coda Bubonico",
    "Coda Caustacyst",
    "Coda Hirudo",
    "Coda Pathocyst",
    "Coda Synapse",
    "Coda Tysis"
  ]
});

export function codaRotation(now = Date.now()) {
  const current = Math.max(0, now - ANCHOR_MS);
  const index = Math.floor(current / PERIOD_MS);
  const batch = index % 2 === 0 ? "B" : "A";
  const startMs = ANCHOR_MS + index * PERIOD_MS;
  const nextMs = startMs + PERIOD_MS;
  const nextBatch = batch === "A" ? "B" : "A";
  return {
    batch,
    weapons: [...CODA_BATCHES[batch]],
    nextBatch,
    nextWeapons: [...CODA_BATCHES[nextBatch]],
    startedAt: new Date(startMs).toISOString(),
    nextRotation: new Date(nextMs).toISOString(),
    remainingSeconds: Math.max(0, Math.floor((nextMs - now) / 1000))
  };
}
