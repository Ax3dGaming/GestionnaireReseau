import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Download,
  Eye,
  FolderOpen,
  GitCompare,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { BackupMetadataDTO, PaginatedResult } from '@gr/shared';
import {
  api,
  type AppStatePayload,
  type BackupDiffPayload,
  type BackupRestoreExecutePayload,
  type BackupRestorePreviewPayload,
} from '../api/client';
import { Modal } from '../components/Modal';

export function BackupsPage({
  state,
  onToast,
}: {
  state: AppStatePayload;
  onToast: (message: string, kind?: 'ok' | 'ko' | 'info') => void;
}) {
  const [deviceFilter, setDeviceFilter] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PaginatedResult<BackupMetadataDTO> | null>(null);
  const [loading, setLoading] = useState(false);
  const [creatingId, setCreatingId] = useState<string | null>(null);

  // View content modal
  const [viewed, setViewed] = useState<{ backup: BackupMetadataDTO; content: string } | null>(null);

  // Diff modal
  const [diffPayload, setDiffPayload] = useState<BackupDiffPayload | null>(null);
  const [diffLeftId, setDiffLeftId] = useState<number | null>(null);
  const [diffRightId, setDiffRightId] = useState<string>('running');
  const [diffBusy, setDiffBusy] = useState(false);

  // Restore modal
  const [restorePreview, setRestorePreview] = useState<BackupRestorePreviewPayload | null>(null);
  const [restoreResult, setRestoreResult] = useState<BackupRestoreExecutePayload | null>(null);
  const [backupBeforeRestore, setBackupBeforeRestore] = useState(true);
  const [restoreBusy, setRestoreBusy] = useState(false);

  const loadBackups = useCallback(async () => {
    setLoading(true);
    const res = await api.listBackups({
      page,
      pageSize: 15,
      deviceId: deviceFilter || undefined,
    });
    setLoading(false);
    if (res.ok && res.data) {
      setData(res.data);
    } else {
      onToast(res.error ?? 'Impossible de charger les sauvegardes.', 'ko');
    }
  }, [page, deviceFilter, onToast]);

  useEffect(() => {
    void loadBackups();
  }, [loadBackups]);

  async function createForDevice(deviceId: string) {
    setCreatingId(deviceId);
    const res = await api.createBackup(deviceId);
    setCreatingId(null);
    if (res.ok && res.data) {
      onToast(`Sauvegarde créée : ${res.data.filename}`, 'ok');
      void loadBackups();
    } else {
      onToast(res.error ?? 'Échec de la sauvegarde.', 'ko');
    }
  }

  async function openView(id: number) {
    const res = await api.getBackupContent(id);
    if (res.ok && res.data) {
      setViewed(res.data);
    } else {
      onToast(res.error ?? 'Lecture impossible.', 'ko');
    }
  }

  async function runDiff(leftId: number, target: string) {
    setDiffLeftId(leftId);
    setDiffRightId(target);
    setDiffBusy(true);
    const res = await api.diffBackups({
      leftId,
      rightId: target === 'running' ? undefined : Number(target),
      againstRunning: target === 'running',
    });
    setDiffBusy(false);
    if (res.ok && res.data) {
      setDiffPayload(res.data);
    } else {
      onToast(res.error ?? 'Comparaison impossible.', 'ko');
    }
  }

  async function openRestorePreview(id: number) {
    setRestoreBusy(true);
    setRestoreResult(null);
    const res = await api.restoreBackup(id, {
      preview: true,
      confirmed: false,
      backupBeforeRestore,
    });
    setRestoreBusy(false);
    if (res.ok && res.data && res.data.preview) {
      setRestorePreview(res.data);
    } else {
      onToast(res.error ?? 'Impossible de préparer la restauration.', 'ko');
    }
  }

  async function confirmRestore() {
    if (!restorePreview) return;
    setRestoreBusy(true);
    const res = await api.restoreBackup(restorePreview.backup.id, {
      preview: false,
      confirmed: true,
      backupBeforeRestore,
    });
    setRestoreBusy(false);
    if (res.ok && res.data && !res.data.preview) {
      setRestorePreview(null);
      setRestoreResult(res.data);
      void loadBackups();
    } else {
      onToast(res.error ?? 'La restauration a échoué.', 'ko');
    }
  }

  async function handleDelete(item: BackupMetadataDTO) {
    if (!window.confirm(`Supprimer définitivement la sauvegarde « ${item.filename} » ?`)) {
      return;
    }
    const res = await api.deleteBackup(item.id);
    if (res.ok) {
      onToast('Sauvegarde supprimée.', 'ok');
      void loadBackups();
    } else {
      onToast(res.error ?? 'Suppression impossible.', 'ko');
    }
  }

  const sameDeviceBackups = (data?.items ?? []).filter((b) =>
    diffLeftId ? b.id !== diffLeftId : true,
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Sauvegardes, comparateur & restauration</h1>
          <p className="mt-1 text-sm text-slate-500">
            Copiez la configuration à la demande, comparez deux versions ligne par ligne et restaurez en un clic.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {state.devices.map((dev) => (
            <button
              key={dev.id}
              type="button"
              disabled={creatingId !== null}
              onClick={() => createForDevice(dev.id)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Archive className="h-3.5 w-3.5" />
              {creatingId === dev.id ? 'Copie…' : `Sauvegarder ${dev.name}`}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void api.openBackupFolder()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <FolderOpen className="h-3.5 w-3.5" /> Dossier
          </button>
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <select
          value={deviceFilter}
          onChange={(e) => {
            setDeviceFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
        >
          <option value="">Tous les appareils</option>
          {state.devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        {data ? (
          <span className="text-xs text-slate-500">
            {data.total} sauvegarde(s) · page {data.page} / {data.totalPages}
          </span>
        ) : null}
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500 uppercase">
              <th className="px-4 py-3">Date</th>
              <th className="px-4 py-3">Appareil</th>
              <th className="px-4 py-3">Fichier</th>
              <th className="px-4 py-3">Taille</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && !data ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                  Chargement…
                </td>
              </tr>
            ) : (data?.items.length ?? 0) === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                  Aucune sauvegarde enregistrée pour le moment.
                </td>
              </tr>
            ) : (
              data!.items.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 text-xs text-slate-700">{item.createdAt}</td>
                  <td className="px-4 py-3">
                    <span className="text-xs font-semibold text-slate-900">{item.deviceName}</span>
                    {item.isAuto ? (
                      <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        Auto
                      </span>
                    ) : null}
                    {item.isDemo ? (
                      <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                        Démo
                      </span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-600">{item.filename}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {(item.sizeBytes / 1024).toFixed(1)} Ko
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => void openView(item.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Eye className="h-3.5 w-3.5" /> Voir
                      </button>
                      <button
                        type="button"
                        disabled={diffBusy}
                        onClick={() => void runDiff(item.id, 'running')}
                        className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100"
                      >
                        <GitCompare className="h-3.5 w-3.5" /> Diff
                      </button>
                      <button
                        type="button"
                        disabled={restoreBusy}
                        onClick={() => void openRestorePreview(item.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Restaurer
                      </button>
                      <a
                        href={`/api/backups/${item.id}?download=1`}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleDelete(item)}
                        className="inline-flex items-center rounded-lg border border-rose-200 p-1 text-rose-600 hover:bg-rose-50"
                        title="Supprimer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {data && data.totalPages > 1 ? (
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium disabled:opacity-40"
          >
            Précédent
          </button>
          <button
            type="button"
            disabled={page >= data.totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium disabled:opacity-40"
          >
            Suivant
          </button>
        </div>
      ) : null}

      {/* VIEW MODAL */}
      {viewed ? (
        <Modal
          title={viewed.backup.filename}
          subtitle={`${viewed.backup.deviceName} · ${viewed.backup.createdAt} · SHA-256 ${viewed.backup.sha256.slice(0, 12)}…`}
          size="lg"
          onClose={() => setViewed(null)}
        >
          <pre className="max-h-[60vh] overflow-auto rounded-xl bg-slate-950 p-4 font-mono text-xs text-emerald-300">
            {viewed.content}
          </pre>
        </Modal>
      ) : null}

      {/* DIFF MODAL */}
      {diffPayload ? (
        <Modal
          title="Comparateur de configurations (Diff)"
          subtitle={`${diffPayload.left.label}  ⟶  ${diffPayload.right.label}`}
          icon={<GitCompare className="h-5 w-5" />}
          size="xl"
          onClose={() => setDiffPayload(null)}
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-700">Comparer avec :</span>
                <select
                  value={diffRightId}
                  onChange={(e) => diffLeftId && void runDiff(diffLeftId, e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                >
                  <option value="running">Configuration actuelle (en direct)</option>
                  {sameDeviceBackups.map((b) => (
                    <option key={b.id} value={String(b.id)}>
                      {b.filename} ({b.createdAt})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-3 font-mono font-semibold">
                <span className="text-emerald-700">+{diffPayload.diff.stats.added} ajoutées</span>
                <span className="text-rose-700">-{diffPayload.diff.stats.removed} supprimées</span>
                <span className="text-slate-500">{diffPayload.diff.stats.unchanged} identiques</span>
              </div>
            </div>

            <div className="max-h-[60vh] overflow-auto rounded-xl border border-slate-200 bg-slate-950 font-mono text-xs">
              {diffPayload.diff.lines.map((line, idx) => (
                <div
                  key={idx}
                  className={`flex px-3 py-0.5 ${
                    line.type === 'added'
                      ? 'bg-emerald-950/70 text-emerald-300'
                      : line.type === 'removed'
                        ? 'bg-rose-950/70 text-rose-300'
                        : 'text-slate-300'
                  }`}
                >
                  <span className="w-10 shrink-0 select-none text-right text-slate-500">
                    {line.leftLine ?? ''}
                  </span>
                  <span className="w-10 shrink-0 select-none text-right text-slate-500">
                    {line.rightLine ?? ''}
                  </span>
                  <span className="mx-2 w-3 shrink-0 select-none font-bold">
                    {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                  </span>
                  <span className="whitespace-pre-wrap">{line.content}</span>
                </div>
              ))}
            </div>
          </div>
        </Modal>
      ) : null}

      {/* RESTORE PREVIEW MODAL */}
      {restorePreview ? (
        <Modal
          title={`Restaurer « ${restorePreview.backup.filename} »`}
          subtitle={`${restorePreview.commands.length} commandes prêtes à être appliquées sur ${restorePreview.backup.deviceName}`}
          icon={<RotateCcw className="h-5 w-5" />}
          size="lg"
          onClose={() => setRestorePreview(null)}
          footer={
            <>
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={restoreBusy}
                onClick={confirmRestore}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {restoreBusy ? 'Restauration en cours…' : 'Confirmer et restaurer'}
              </button>
            </>
          }
        >
          <div className="space-y-4">
            {restorePreview.warnings.length > 0 ? (
              <div className="space-y-1 rounded-xl bg-amber-50 p-3.5 text-xs text-amber-900 ring-1 ring-amber-200">
                <div className="font-semibold">Points d&apos;attention :</div>
                {restorePreview.warnings.map((w, idx) => (
                  <div key={idx}>• {w}</div>
                ))}
              </div>
            ) : null}

            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-800">
              <input
                type="checkbox"
                checked={backupBeforeRestore}
                onChange={(e) => setBackupBeforeRestore(e.target.checked)}
              />
              Faire une sauvegarde de sécurité automatique juste avant la restauration (recommandé)
            </label>

            <div>
              <div className="mb-1.5 text-xs font-semibold text-slate-700">
                Aperçu des {restorePreview.commands.length} commandes Cisco ({restorePreview.skippedLines} lignes non exécutables ignorées) :
              </div>
              <pre className="max-h-64 overflow-auto rounded-xl bg-slate-950 p-3.5 font-mono text-[11px] text-emerald-300">
                {restorePreview.commands.join('\n')}
              </pre>
            </div>
          </div>
        </Modal>
      ) : null}

      {/* RESTORE RESULT MODAL */}
      {restoreResult ? (
        <Modal
          title="Résultat de la restauration"
          icon={<RotateCcw className="h-5 w-5" />}
          size="lg"
          onClose={() => setRestoreResult(null)}
        >
          <div className="space-y-3 text-sm">
            {restoreResult.errors.length === 0 ? (
              <div className="rounded-xl bg-emerald-50 p-3.5 text-emerald-900 ring-1 ring-emerald-200">
                Restauration terminée : {restoreResult.commandsCount} commandes appliquées sans erreur.
                {restoreResult.savedMessage ? ` ${restoreResult.savedMessage}` : ''}
              </div>
            ) : (
              <div className="rounded-xl bg-rose-50 p-3.5 text-rose-900 ring-1 ring-rose-200">
                {restoreResult.errors.length} erreur(s) rencontrée(s) pendant la restauration.
              </div>
            )}
            {restoreResult.safetyBackup ? (
              <div className="text-xs text-slate-600">
                Sauvegarde de sécurité préalable créée : <code>{restoreResult.safetyBackup.filename}</code>
              </div>
            ) : null}
            <details className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <summary className="cursor-pointer text-xs font-semibold text-slate-700">
                Transcription complète
              </summary>
              <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
                {restoreResult.transcript.join('\n')}
              </pre>
            </details>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
