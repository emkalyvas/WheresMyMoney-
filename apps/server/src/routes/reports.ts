import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { type ReportPage, reportPageSchema } from '@wmm/shared';
import type { AppContext } from '../context';

const pagesArraySchema = z.array(reportPageSchema).min(1);

function parsePagesQuery(raw?: string): ReportPage[] | undefined {
  if (!raw) return undefined;
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return pagesArraySchema.parse(parts);
}

export function reportRoutes(app: FastifyInstance, ctx: AppContext) {
  const download = async (reply: FastifyReply, rawPages?: string) => {
    const pages = parsePagesQuery(rawPages);
    try {
      const { pdf, filename } = await ctx.reports.generatePdf(undefined, pages);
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
  app.get<{ Querystring: { pages?: string } }>('/api/reports/pdf', async (req, reply) => download(reply, req.query.pages));
  /** v1 path */
  app.get<{ Querystring: { pages?: string } }>('/api/report/pdf', async (req, reply) => download(reply, req.query.pages));

  app.post('/api/reports/send', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const body = z.object({ pages: pagesArraySchema.optional() }).parse(req.body ?? {});
    if (!ctx.reports.emailConfigured()) {
      return reply.code(409).send({ success: false, error: 'E-mail is not configured', code: 'NOT_CONFIGURED' });
    }
    try {
      await ctx.reports.sendReport('manual', body.pages);
      return { success: true };
    } catch (err) {
      return reply.code(502).send({ success: false, error: (err as Error).message });
    }
  });
}
