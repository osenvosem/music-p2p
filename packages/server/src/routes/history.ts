import { Router } from 'express';
import { and, desc, eq, notInArray, sql } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';

const router: Router = Router();

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

// Read lazily so tests can override PLAY_HISTORY_MAX after module load.
function maxHistory(): number {
  return Math.max(parseInt(process.env.PLAY_HISTORY_MAX || '500', 10), 1);
}

function pruneForUser(userId: string): void {
  const db = getDb();
  const kept = db
    .select({ id: schema.playHistory.id })
    .from(schema.playHistory)
    .where(eq(schema.playHistory.userId, userId))
    .orderBy(desc(schema.playHistory.playedAt), desc(schema.playHistory.id))
    .limit(maxHistory());
  db.delete(schema.playHistory)
    .where(and(
      eq(schema.playHistory.userId, userId),
      notInArray(schema.playHistory.id, kept)
    ))
    .run();
}

router.post('/', (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const { trackId, trackTitle, trackPosition, albumId, albumTitle, artistName, albumImageUrl } = req.body ?? {};
  if (!trackId || !trackTitle) {
    res.status(400).json({ error: 'trackId and trackTitle are required' });
    return;
  }
  const row = getDb().insert(schema.playHistory).values({
    userId: user.id,
    trackId: String(trackId),
    trackTitle: String(trackTitle),
    trackPosition: trackPosition != null ? Number(trackPosition) : null,
    albumId: albumId ?? null,
    albumTitle: albumTitle ?? null,
    artistName: artistName ?? null,
    albumImageUrl: albumImageUrl ?? null,
    // Millisecond-precision ISO timestamp so a replay (same row, same id) still
    // sorts above rows inserted earlier in the same second.
    playedAt: sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
  }).onConflictDoUpdate({
    target: [schema.playHistory.userId, schema.playHistory.trackId],
    set: {
      trackTitle: String(trackTitle),
      trackPosition: trackPosition != null ? Number(trackPosition) : null,
      albumId: albumId ?? null,
      albumTitle: albumTitle ?? null,
      artistName: artistName ?? null,
      albumImageUrl: albumImageUrl ?? null,
      playedAt: sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
    },
  }).returning().get();
  pruneForUser(user.id);
  res.status(201).json({ id: row.id, playedAt: row.playedAt });
});

router.get('/', async (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? DEFAULT_LIMIT), 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const offset = Math.max(parseInt(String(req.query.offset ?? '0'), 10) || 0, 0);
  const db = getDb();
  const items = db.select().from(schema.playHistory)
    .where(eq(schema.playHistory.userId, user.id))
    .orderBy(desc(schema.playHistory.playedAt), desc(schema.playHistory.id))
    .limit(limit).offset(offset).all();
  const total = await db.$count(schema.playHistory, eq(schema.playHistory.userId, user.id));
  res.json({ items, total });
});

router.delete('/', (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  getDb().delete(schema.playHistory).where(eq(schema.playHistory.userId, user.id)).run();
  res.status(204).end();
});

router.delete('/:id', (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) { res.status(400).json({ error: 'Invalid id' }); return; }
  const result = getDb().delete(schema.playHistory)
    .where(and(eq(schema.playHistory.id, id), eq(schema.playHistory.userId, user.id))).run();
  if (result.changes === 0) { res.status(404).json({ error: 'Not found' }); return; }
  res.status(204).end();
});

export { router as historyRouter };
