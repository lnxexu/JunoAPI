import { Router } from 'express';
import { z } from 'zod';
import { mutateStore, withStore } from '../store.js';

const updateProfileSchema = z.object({
  email: z.email().optional(),
  name: z.string().min(1).optional(),
  companyName: z.string().min(1).optional(),
  plan: z.enum(['starter', 'professional', 'enterprise']).optional(),
});

export const authRouter = Router();

authRouter.get('/me', async (_req, res, next) => {
  try {
    const user = await withStore((store) => store.user);
    res.json(user);
  } catch (error) {
    next(error);
  }
});

authRouter.patch('/profile', async (req, res, next) => {
  try {
    const data = updateProfileSchema.parse(req.body);
    const updatedUser = await mutateStore((store) => {
      store.user = {
        ...store.user,
        ...data,
      };

      return store.user;
    });

    res.json(updatedUser);
  } catch (error) {
    next(error);
  }
});
