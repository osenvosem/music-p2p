import { fromNodeHeaders } from 'better-auth/node';
import type { Request, Response, NextFunction } from 'express';
import { auth } from '../auth.js';

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    res.locals.user = session.user;
    res.locals.session = session.session;
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized' });
  }
}
