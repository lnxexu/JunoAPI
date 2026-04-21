import { Router } from 'express';
import { z } from 'zod';
import { mutateStore, withStore } from '../store.js';

const toggleAiSchema = z.object({
  enabled: z.boolean(),
});

export const settingsRouter = Router();

settingsRouter.get('/integrations', async (_req, res, next) => {
  try {
    const integrations = await withStore((store) => store.integrations);
    res.json(integrations);
  } catch (error) {
    next(error);
  }
});

settingsRouter.post('/ai-toggle', async (req, res, next) => {
  try {
    const { enabled } = toggleAiSchema.parse(req.body);

    await mutateStore((store) => {
      store.settings.aiEnabled = enabled;
      return true;
    });

    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});
