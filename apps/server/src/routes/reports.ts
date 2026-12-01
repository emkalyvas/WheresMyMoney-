import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  type ReportPage,
  type ReportPeriod,
  reportPageSchema,
  reportPeriodKindSchema,
  reportPeriodSchema,
} from '@wmm/shared';
import type { AppContext } from '../context';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const pagesArraySchema = z.array(reportPageSchema).min(1);

interface PdfQuery {
  pages?: string;
  period?: string;
  months?: string;
  from?: string;
  to?: string;
}

function parsePagesQuery(raw?: string): ReportPage[] | undefined {
  if (!raw) return undefined;
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return pagesArraySchema.parse(parts);
}

function parsePeriodQuery(q: PdfQuery): ReportPeriod | undefined {
  if (!q.period && !q.from && !q.to) return undefined;
  if (!q.period && (q.from || q.to)) {
    return reportPeriodSchema.parse({ kind: 'custom', from: q.from, to: q.to });
  }
  const kind = reportPeriodKindSchema.parse(q.period);
  const months = q.months !== undefined ? Number(q.months) : undefined;
  return reportPeriodSchema.parse({
    kind,
    ...(months !== undefined ? { months } : {}),
    ...(q.from ? { from: isoDate.parse(q.from) } : {}),
    ...(q.to ? { to: isoDate.parse(q.to) } : {}),
  });
}

export function reportRoutes(app: FastifyInstance, ctx: AppContext) {
  const download = async (reply: FastifyReply, query: PdfQuery) => {
    const pages = parsePagesQuery(query.pages);
    const period = parsePeriodQuery(query);
    try {
      const { pdf, filename } = await ctx.reports.generatePdf(undefined, { pages, period });
      ctx.reports.recordGenerated();
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .header('Cache-Control', 'no-store')
        .send(pdf);
    } catch (err) {
      if ((err as Error).message === 'NO_DATA') {
        return reply.code(503).send({ success: false, error: 'No statistics available yet', code: 'NO_DATA' });
      }
      throw err;
    }
  };

  app.get('/api/reports', async () => ctx.reports.overview());
  app.get<{ Querystring: PdfQuery }>('/api/reports/pdf', async (req, reply) => download(reply, req.query));
  /** v1 path */
  app.get<{ Querystring: PdfQuery }>('/api/report/pdf', async (req, reply) => download(reply, req.query));

  app.post('/api/reports/send', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const body = z
      .object({
        pages: pagesArraySchema.optional(),
        period: reportPeriodSchema.optional(),
      })
      .parse(req.body ?? {});
    if (!ctx.reports.emailConfigured()) {
      return reply.code(409).send({ success: false, error: 'E-mail is not configured', code: 'NOT_CONFIGURED' });
    }
    try {
      await ctx.reports.sendReport('manual', { pages: body.pages, period: body.period });
      return { success: true };
    } catch (err) {
      return reply.code(502).send({ success: false, error: (err as Error).message });
    }
  });
}
