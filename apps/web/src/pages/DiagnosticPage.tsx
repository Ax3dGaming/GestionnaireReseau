import { useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Play, XCircle } from 'lucide-react';
import type { DiagnosticReportDTO } from '@gr/shared';
import { api } from '../api/client';

export function DiagnosticPage({
  onToast,
}: {
  onToast: (message: string, kind?: 'ok' | 'ko' | 'info') => void;
}) {
  const [report, setReport] = useState<DiagnosticReportDTO | null>(null);
  const [running, setRunning] = useState(false);

  async function run() {
    setRunning(true);
    const res = await api.runDiagnostic();
    setRunning(false);
    if (res.ok && res.data) {
      setReport(res.data);
    } else {
      onToast(res.error ?? 'Le diagnostic a échoué.', 'ko');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Diagnostic complet du réseau</h1>
          <p className="mt-1 text-sm text-slate-500">
            Teste automatiquement chaque équipement (paramétrage, ping/port, connexion administrateur et lecture des ports) et explique quoi faire en cas d&apos;anomalie.
          </p>
        </div>
        <button
          type="button"
          disabled={running}
          onClick={run}
          className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
        >
          <Play className="h-4 w-4" />
          {running ? 'Diagnostic en cours…' : 'Lancer le diagnostic'}
        </button>
      </div>

      {report ? (
        <div className="space-y-4">
          <div
            className={`flex items-center gap-3 rounded-2xl p-4 text-sm font-semibold ring-1 ${
              report.overallStatus === 'ok'
                ? 'bg-emerald-50 text-emerald-900 ring-emerald-200'
                : report.overallStatus === 'warn'
                  ? 'bg-amber-50 text-amber-900 ring-amber-200'
                  : 'bg-rose-50 text-rose-900 ring-rose-200'
            }`}
          >
            {report.overallStatus === 'ok' ? (
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            ) : report.overallStatus === 'warn' ? (
              <AlertTriangle className="h-5 w-5 text-amber-600" />
            ) : (
              <XCircle className="h-5 w-5 text-rose-600" />
            )}
            <span>
              {report.overallStatus === 'ok'
                ? 'Tout fonctionne correctement sur l’ensemble des équipements.'
                : report.overallStatus === 'warn'
                  ? 'Le diagnostic a relevé des avertissements à vérifier.'
                  : 'Un ou plusieurs équipements nécessitent une intervention.'}
            </span>
          </div>

          <div className="space-y-2.5">
            {report.steps.map((step) => (
              <div
                key={step.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-3">
                    {step.status === 'ok' ? (
                      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                    ) : step.status === 'warn' ? (
                      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
                    ) : (
                      <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                    )}
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        {step.deviceName} — {step.label}
                      </div>
                      <p className="mt-0.5 text-sm text-slate-600">{step.summary}</p>
                      {step.remedy ? (
                        <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200">
                          <b>Action conseillée :</b> {step.remedy}
                        </div>
                      ) : null}
                      {step.details ? (
                        <details className="mt-2 text-xs text-slate-500">
                          <summary className="cursor-pointer font-medium">Détails techniques</summary>
                          <pre className="mt-1.5 overflow-x-auto rounded-lg bg-slate-950 p-2.5 font-mono text-[11px] text-slate-200">
                            {step.details}
                          </pre>
                        </details>
                      ) : null}
                    </div>
                  </div>
                  <span className="font-mono text-xs text-slate-400">{step.durationMs} ms</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <Activity className="h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-medium text-slate-700">
            Cliquez sur « Lancer le diagnostic » pour vérifier tous vos équipements.
          </p>
        </div>
      )}
    </div>
  );
}
