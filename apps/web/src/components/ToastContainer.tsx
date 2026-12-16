import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

export interface ToastItem {
  id: number;
  message: string;
  kind: 'ok' | 'ko' | 'info';
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) {
    return null;
  }

  return (
    <div className="fixed right-5 bottom-5 z-50 flex max-w-md flex-col gap-2.5">
      {toasts.map((t) => (
        <div
          key={t.id}
          onClick={() => onDismiss(t.id)}
          className={`flex cursor-pointer items-start gap-2.5 rounded-xl px-4 py-3 text-sm font-medium shadow-lg ring-1 transition ${
            t.kind === 'ok'
              ? 'bg-emerald-600 text-white ring-emerald-500'
              : t.kind === 'ko'
                ? 'bg-rose-600 text-white ring-rose-500'
                : 'bg-slate-900 text-white ring-slate-700'
          }`}
        >
          {t.kind === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : t.kind === 'ko' ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}
