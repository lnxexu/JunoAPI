import { Router } from 'express';
import { z } from 'zod';
import { mutateStore, withStore } from '../store.js';

const updateLeadStatusSchema = z.object({
  status: z.enum(['new', 'contacted', 'converted']),
});

const parseLeadId = (rawId: string) => {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id < 1) {
    throw new Error('Invalid lead id.');
  }

  return id;
};

const buildCsv = (rows: string[][]) => {
  return rows
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n');
};

export const leadsRouter = Router();

leadsRouter.get('/', async (_req, res, next) => {
  try {
    const leads = await withStore((store) => store.leads);
    res.json(leads);
  } catch (error) {
    next(error);
  }
});

leadsRouter.patch('/:id/status', async (req, res, next) => {
  try {
    const leadId = parseLeadId(req.params.id);
    const { status } = updateLeadStatusSchema.parse(req.body);

    const updatedLead = await mutateStore((store) => {
      const lead = store.leads.find((item) => item.id === leadId);
      if (!lead) {
        throw new Error('Lead not found.');
      }

      lead.status = status;
      return lead;
    });

    res.json(updatedLead);
  } catch (error) {
    if (error instanceof Error && error.message === 'Lead not found.') {
      res.status(404).json({ message: error.message });
      return;
    }

    next(error);
  }
});

leadsRouter.get('/export', async (_req, res, next) => {
  try {
    const csv = await withStore((store) => {
      const rows = [
        ['Name', 'Email', 'Phone', 'Source', 'Status', 'Interest', 'Value', 'Date'],
        ...store.leads.map((lead) => [
          lead.name,
          lead.email,
          lead.phone,
          lead.source,
          lead.status,
          lead.interest,
          lead.value,
          lead.date,
        ]),
      ];

      return buildCsv(rows);
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="leads-export.csv"');
    res.status(200).send(csv);
  } catch (error) {
    next(error);
  }
});
