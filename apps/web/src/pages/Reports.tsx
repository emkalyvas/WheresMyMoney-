import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { REPORT_PAGES, type ReportPage, type ReportPeriod } from '@wmm/shared';
import { PageHeader } from '@/components/layout/AppShell';
import { ReportPagePicker } from '@/components/ReportPagePicker';
import { ReportPeriodPicker } from '@/components/ReportPeriodPicker';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Badge, Skeleton } from '@/components/ui/misc';
import { api, download } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { keys, useReports, useSettings, useStats } from '@/lib/queries';
import { useView } from '@/lib/view';

const DEFAULT_PERIOD: ReportPeriod = { kind: 'all', months: 3 };

function buildPdfQuery(pages: ReportPage[], period: ReportPeriod): string {
  const params = new URLSearchParams();
  params.set('pages', pages.join(','));
  params.set('period', period.kind);
  if (period.kind === 'past_months') params.set('months', String(period.months));
  if (period.kind === 'custom' && period.from && period.to) {
    params.set('from', period.from);
    params.set('to', period.to);
  }
  return `?${params.toString()}`;
}

export default function Reports() {
  const { t } = useTranslation();
  const f = useFormat();
  const qc = useQueryClient();
  const reports = useReports();
  const settings = useSettings();
  const stats = useStats();
  const { customRange } = useView();
  const [downloading, setDownloading] = useState(false);
  const [customPages, setCustomPages] = useState<ReportPage[] | null>(null);
  const [customPeriod, setCustomPeriod] = useState<ReportPeriod | null>(null);

  const r = settings.data?.settings.reports;
  const taxEnabled = stats.data?.data?.tax.enabled ?? (settings.data?.settings.tax.module !== 'none');
  const pages = customPages ?? r?.pages ?? [...REPORT_PAGES];
  const period: ReportPeriod =
    customPeriod ??
    (customRange
      ? { kind: 'custom', months: 3, from: customRange.from, to: customRange.to }
      : (r?.defaultPeriod ?? DEFAULT_PERIOD));

  const periodInvalid = period.kind === 'custom' && (!period.from || !period.to || period.from > period.to);
  const canGenerate = pages.length > 0 && !periodInvalid;

  const send = useMutation({
    mutationFn: () => api.post('/api/reports/send', { pages, period }),
    onSuccess: () => toast.success(t('reports.sent')),
    onError: (e) => toast.error(e.message),
    onSettled: () => void qc.invalidateQueries({ queryKey: keys.reports }),
  });

  const onDownload = async () => {
    if (!canGenerate) return;
    setDownloading(true);
    try {
      await download(`/api/reports/pdf${buildPdfQuery(pages, period)}`, 'WheresMyMoney_Report.pdf');
      void qc.invalidateQueries({ queryKey: keys.reports });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <>
      <PageHeader title={t('reports.title')} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="lg:col-span-2">
          <CardHeader title={t('reports.periodTitle')} description={t('reports.periodHint')} />
          <CardContent className="pt-2">
            <ReportPeriodPicker value={period} onChange={setCustomPeriod} />
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title={t('reports.pagesTitle')} description={t('reports.pagesHint')} />
          <CardContent className="pt-2">
            <ReportPagePicker value={pages} onChange={setCustomPages} taxEnabled={taxEnabled} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader title={t('reports.pdf')} description={t('reports.pdfBody')} />
          <CardContent>
            <Button onClick={onDownload} disabled={downloading || !canGenerate}>
              <Download /> {downloading ? t('reports.generating') : t('reports.download')}
            </Button>
            {r?.redactAccountNames && <p className="mt-3 text-xs text-muted-foreground">{t('reports.redactNote')}</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader title={t('reports.email')} />
          <CardContent className="grid gap-3 text-sm">
            {!reports.data ? (
              <Skeleton className="h-16" />
            ) : !reports.data.emailConfigured ? (
              <>
                <p className="text-muted-foreground">{t('reports.emailNotConfigured')}</p>
                <div>
                  <Button asChild variant="outline">
                    <Link to="/settings/reports">{t('reports.configure')}</Link>
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="font-medium">{t('reports.schedule')}</div>
                  <p className="text-muted-foreground">
                    {r?.scheduleEnabled
                      ? t('reports.scheduleOn', { day: r.dayOfMonth, time: r.time, count: r.recipients.length })
                      : t('reports.scheduleOff')}
                  </p>
                  {reports.data.nextRunAt && (
                    <p className="mt-1 text-xs text-muted-foreground">{t('reports.nextRun', { date: f.dateTime(reports.data.nextRunAt) })}</p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => send.mutate()} disabled={send.isPending || !canGenerate}>
                    <Mail /> {send.isPending ? t('reports.sending') : t('reports.sendNow')}
                  </Button>
                  <Button asChild variant="ghost">
                    <Link to="/settings/reports">{t('reports.configure')}</Link>
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title={t('reports.history')} />
          <CardContent className="pt-3">
            {!reports.data ? (
              <Skeleton className="h-24" />
            ) : reports.data.runs.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{t('reports.noHistory')}</p>
            ) : (
              <ul className="divide-y text-sm">
                {reports.data.runs.map((run) => (
                  <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <div className="font-medium">{t(`reports.trigger.${run.trigger}`)}</div>
                      <div className="text-xs text-muted-foreground">{f.dateTime(run.createdAt)}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      {run.error && <span className="text-xs text-muted-foreground">{run.error}</span>}
                      <Badge tone={run.status === 'failed' ? 'negative' : run.status === 'sent' ? 'positive' : 'neutral'}>
                        {t(`reports.status.${run.status}`)}
                      </Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
