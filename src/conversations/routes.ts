import { Router } from 'express';
import { z } from 'zod';
import { mutateStore, nextNumericId, withStore } from '../store.js';

const sendMessageSchema = z.object({
  text: z.string().trim().min(1),
  useAI: z.boolean(),
});

const parseConversationId = (rawId: string) => {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id < 1) {
    throw new Error('Invalid conversation id.');
  }

  return id;
};

export const conversationsRouter = Router();

conversationsRouter.get('/', async (_req, res, next) => {
  try {
    const conversations = await withStore((store) => store.conversations);
    res.json(conversations);
  } catch (error) {
    next(error);
  }
});

conversationsRouter.get('/:id', async (req, res, next) => {
  try {
    const conversationId = parseConversationId(req.params.id);
    const conversation = await withStore((store) => store.conversations.find((item) => item.id === conversationId));

    if (!conversation) {
      res.status(404).json({ message: 'Conversation not found.' });
      return;
    }

    res.json(conversation);
  } catch (error) {
    next(error);
  }
});

conversationsRouter.get('/:id/messages', async (req, res, next) => {
  try {
    const conversationId = parseConversationId(req.params.id);

    const messages = await withStore((store) => {
      return store.messages[String(conversationId)] ?? [];
    });

    res.json(messages);
  } catch (error) {
    next(error);
  }
});

conversationsRouter.post('/:id/messages', async (req, res, next) => {
  try {
    const conversationId = parseConversationId(req.params.id);
    const { text, useAI } = sendMessageSchema.parse(req.body);

    const message = await mutateStore((store) => {
      const conversation = store.conversations.find((item) => item.id === conversationId);
      if (!conversation) {
        throw new Error('Conversation not found.');
      }

      const key = String(conversationId);
      const existingMessages = store.messages[key] ?? [];
      const nextMessageId = nextNumericId(existingMessages);

      const newMessage = {
        id: nextMessageId,
        conversationId,
        sender: useAI ? 'ai' as const : 'agent' as const,
        text: useAI ? `AI Response: ${text}` : text,
        timestamp: new Date().toISOString(),
        aiGenerated: useAI,
      };

      store.messages[key] = [...existingMessages, newMessage];
      conversation.lastMessage = text;
      conversation.timestamp = newMessage.timestamp;
      conversation.unread = false;
      conversation.aiHandled = useAI;

      return newMessage;
    });

    res.status(201).json(message);
  } catch (error) {
    if (error instanceof Error && error.message === 'Conversation not found.') {
      res.status(404).json({ message: error.message });
      return;
    }

    next(error);
  }
});

conversationsRouter.post('/:id/read', async (req, res, next) => {
  try {
    const conversationId = parseConversationId(req.params.id);

    const updated = await mutateStore((store) => {
      const conversation = store.conversations.find((item) => item.id === conversationId);
      if (!conversation) {
        return false;
      }

      conversation.unread = false;
      return true;
    });

    if (!updated) {
      res.status(404).json({ message: 'Conversation not found.' });
      return;
    }

    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});
