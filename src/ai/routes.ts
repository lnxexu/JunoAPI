import { Router } from 'express';
import { z } from 'zod';
import { mutateStore, nextNumericId, withStore } from '../store.js';

const createKnowledgeSchema = z.object({
  question: z.string().trim().min(1),
  answer: z.string().trim().min(1),
  category: z.string().trim().min(1),
});

const updateKnowledgeSchema = z.object({
  question: z.string().trim().min(1).optional(),
  answer: z.string().trim().min(1).optional(),
  category: z.string().trim().min(1).optional(),
});

const testAiSchema = z.object({
  question: z.string().trim().min(1),
});

const parseKnowledgeId = (rawId: string) => {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id < 1) {
    throw new Error('Invalid knowledge item id.');
  }

  return id;
};

export const aiRouter = Router();

aiRouter.get('/knowledge-base', async (_req, res, next) => {
  try {
    const knowledgeBase = await withStore((store) => store.knowledgeBase);
    res.json(knowledgeBase);
  } catch (error) {
    next(error);
  }
});

aiRouter.post('/knowledge-base', async (req, res, next) => {
  try {
    const input = createKnowledgeSchema.parse(req.body);

    const item = await mutateStore((store) => {
      const newItem = {
        id: nextNumericId(store.knowledgeBase),
        ...input,
      };

      store.knowledgeBase.push(newItem);
      return newItem;
    });

    res.status(201).json(item);
  } catch (error) {
    next(error);
  }
});

aiRouter.patch('/knowledge-base/:id', async (req, res, next) => {
  try {
    const knowledgeId = parseKnowledgeId(req.params.id);
    const updates = updateKnowledgeSchema.parse(req.body);

    const updatedItem = await mutateStore((store) => {
      const item = store.knowledgeBase.find((entry) => entry.id === knowledgeId);
      if (!item) {
        throw new Error('Knowledge item not found.');
      }

      Object.assign(item, updates);
      return item;
    });

    res.json(updatedItem);
  } catch (error) {
    if (error instanceof Error && error.message === 'Knowledge item not found.') {
      res.status(404).json({ message: error.message });
      return;
    }

    next(error);
  }
});

aiRouter.delete('/knowledge-base/:id', async (req, res, next) => {
  try {
    const knowledgeId = parseKnowledgeId(req.params.id);

    const deleted = await mutateStore((store) => {
      const index = store.knowledgeBase.findIndex((entry) => entry.id === knowledgeId);
      if (index === -1) {
        return false;
      }

      store.knowledgeBase.splice(index, 1);
      return true;
    });

    if (!deleted) {
      res.status(404).json({ message: 'Knowledge item not found.' });
      return;
    }

    res.status(204).send();
  } catch (error) {
    next(error);
  }
});

aiRouter.post('/train', async (_req, res, next) => {
  try {
    const result = await withStore((store) => {
      const baseAccuracy = 0.75;
      const learnedBoost = Math.min(store.knowledgeBase.length * 0.02, 0.2);
      return {
        success: true,
        accuracy: Number((baseAccuracy + learnedBoost).toFixed(2)),
      };
    });

    res.json(result);
  } catch (error) {
    next(error);
  }
});

aiRouter.post('/test', async (req, res, next) => {
  try {
    const { question } = testAiSchema.parse(req.body);

    const result = await withStore((store) => {
      const normalizedQuestion = question.toLowerCase();
      const match = store.knowledgeBase.find((entry) => {
        return entry.question.toLowerCase().includes(normalizedQuestion)
          || normalizedQuestion.includes(entry.question.toLowerCase());
      });

      if (!match) {
        return {
          answer: "I don't have that information in my knowledge base yet. Please connect with a human agent.",
          confidence: 0.45,
        };
      }

      return {
        answer: match.answer,
        confidence: 0.95,
      };
    });

    res.json(result);
  } catch (error) {
    next(error);
  }
});
