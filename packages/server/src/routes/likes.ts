import { Router } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';

const router: Router = Router();

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

router.get('/', async (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? DEFAULT_LIMIT), 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const offset = Math.max(parseInt(String(req.query.offset ?? '0'), 10) || 0, 0);
  const db = getDb();
  const items = db.select().from(schema.trackLikes)
    .where(eq(schema.trackLikes.userId, user.id))
    .orderBy(desc(schema.trackLikes.likedAt), desc(schema.trackLikes.id))
    .limit(limit).offset(offset).all();
  const total = await db.$count(schema.trackLikes, eq(schema.trackLikes.userId, user.id));
  res.json({ items, total });
});

router.post('/', (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const { trackId, trackTitle, trackPosition, albumId, albumTitle, artistName, albumImageUrl } = req.body ?? {};
  if (!trackId || !trackTitle) {
    res.status(400).json({ error: 'trackId and trackTitle are required' });
    return;
  }
  const values = {
    userId: user.id,
    trackId: String(trackId),
    trackTitle: String(trackTitle),
    trackPosition: trackPosition != null ? Number(trackPosition) : null,
    albumId: albumId ?? null,
    albumTitle: albumTitle ?? null,
    artistName: artistName ?? null,
    albumImageUrl: albumImageUrl ?? null,
  };
  const row = getDb().insert(schema.trackLikes).values(values)
    .onConflictDoUpdate({
      target: [schema.trackLikes.userId, schema.trackLikes.trackId],
      set: { ...values, likedAt: sql`CURRENT_TIMESTAMP` },
    })
    .returning().get();
  res.status(201).json({ id: row.id, likedAt: row.likedAt });
});

router.delete('/:trackId', (req, res) => {
  const user = res.locals.user;
  if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const result = getDb().delete(schema.trackLikes)
    .where(and(eq(schema.trackLikes.trackId, req.params.trackId), eq(schema.trackLikes.userId, user.id)))
    .run();
  if (result.changes === 0) { res.status(404).json({ error: 'Not found' }); return; }
  res.status(204).end();
});

export { router as likesRouter };
