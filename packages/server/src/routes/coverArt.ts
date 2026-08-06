import { Router } from 'express';
import axios from 'axios';
import { createChild } from '../logger.js';

const log = createChild('cover-art');
const BASE = process.env.METADATA_SERVICE_URL || 'http://localhost:5555';

const router: Router = Router();

router.get('/:kind/:gid/:size', async (req, res) => {
  const { kind, gid, size } = req.params;
  if (kind !== 'release' && kind !== 'release-group') {
    return res.status(400).json({ error: 'Invalid cover art kind' });
  }
  try {
    const upstream = await axios.get(`${BASE}/cover-art/${kind}/${gid}/${size}`, {
      responseType: 'arraybuffer',
      timeout: 30000,
      validateStatus: () => true,
    });
    res.status(upstream.status);
    for (const [k, v] of Object.entries(upstream.headers)) {
      if (typeof v === 'string' && ['content-type', 'cache-control'].includes(k.toLowerCase())) {
        res.set(k, v);
      }
    }
    if (upstream.status === 200) res.send(Buffer.from(upstream.data));
    else res.json(upstream.data.toString() || { error: 'Cover art unavailable' });
  } catch (err) {
    log.error({ err: (err as Error).message }, 'Metadata service unreachable');
    res.status(503).json({ error: 'Metadata service unavailable' });
  }
});

export { router as coverArtRouter };
