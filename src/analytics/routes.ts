import { Router } from 'express';
import { withStore } from '../store.js';

const formatDayLabel = (date: Date) => {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
};

export const analyticsRouter = Router();

analyticsRouter.get('/stats', async (_req, res, next) => {
  try {
    const stats = await withStore((store) => {
      const totalConversations = store.conversations.length;
      const leadsCaptured = store.leads.length;
      const converted = store.leads.filter((lead) => lead.status === 'converted').length;
      const conversionRate = leadsCaptured > 0 ? (converted / leadsCaptured) * 100 : 0;
      const aiHandledCount = store.conversations.filter((conversation) => conversation.aiHandled).length;
      const responseRate = totalConversations > 0 ? (aiHandledCount / totalConversations) * 100 : 0;

      return {
        totalConversations,
        leadsCaptured,
        responseRate: Number(responseRate.toFixed(1)),
        conversionRate: Number(conversionRate.toFixed(1)),
      };
    });

    res.json(stats);
  } catch (error) {
    next(error);
  }
});

analyticsRouter.get('/charts', async (_req, res, next) => {
  try {
    const chartData = await withStore((store) => {
      const now = new Date();
      const totalMessages = Object.values(store.messages).reduce((count, messages) => count + messages.length, 0);
      const aiMessages = Object.values(store.messages)
        .flat()
        .filter((message) => message.aiGenerated)
        .length;

      const messagesHandled = Array.from({ length: 7 }, (_, index) => {
        const dayOffset = 6 - index;
        const date = new Date(now);
        date.setDate(now.getDate() - dayOffset);

        return {
          date: formatDayLabel(date),
          messages: Math.max(1, Math.round((totalMessages / 7) * (0.9 + index * 0.05))),
          aiHandled: Math.max(1, Math.round((aiMessages / 7) * (0.9 + index * 0.05))),
        };
      });

      const monthLabels = ['Jan', 'Feb', 'Mar', 'Apr'];
      const conversionRate = monthLabels.map((month, index) => ({
        month,
        rate: Number((12 + index * 4).toFixed(1)),
      }));

      const responseTime = [
        { week: 'Week 1', time: 4.1 },
        { week: 'Week 2', time: 3.2 },
        { week: 'Week 3', time: 2.4 },
        { week: 'Week 4', time: 1.6 },
      ];

      const channelMap = new Map<string, number>([
        ['facebook', 0],
        ['instagram', 0],
        ['web', 0],
      ]);

      for (const conversation of store.conversations) {
        channelMap.set(conversation.source, (channelMap.get(conversation.source) ?? 0) + 1);
      }

      const totalChannels = Array.from(channelMap.values()).reduce((sum, value) => sum + value, 0) || 1;
      const channelDistribution = [
        {
          name: 'Facebook',
          value: Math.round(((channelMap.get('facebook') ?? 0) / totalChannels) * 100),
          color: '#3b5998',
        },
        {
          name: 'Instagram',
          value: Math.round(((channelMap.get('instagram') ?? 0) / totalChannels) * 100),
          color: '#E4405F',
        },
        {
          name: 'Web Chat',
          value: Math.round(((channelMap.get('web') ?? 0) / totalChannels) * 100),
          color: '#0EA5E9',
        },
      ];

      return {
        messagesHandled,
        conversionRate,
        responseTime,
        channelDistribution,
      };
    });

    res.json(chartData);
  } catch (error) {
    next(error);
  }
});
