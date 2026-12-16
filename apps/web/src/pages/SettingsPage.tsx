import { useEffect, useState, type FormEvent } from 'react';
import {
  Globe,
  Lock,
  Plus,
  Power,
  RefreshCw,
  Save,
  Shield,
  Trash2,
} from 'lucide-react';
import type {
  AuthStatusDTO,
  ChassisLayout,
  ConnectionMethod,
  DeviceKind,
  DevicePublicDTO,
  SerialPortDTO,
} from '@gr/shared';
import { api, type AppStatePayload } from '../api/client';
import { Modal } from '../components/Modal';

interface SettingsPageProps {
  state: AppStatePayload;
  authStatus: AuthStatusDTO | null;
  onRefreshState: () => Promise<void>;
  onRefreshAuth: () => Promise<void>;
  onToast: (message: string, kind?: 'ok' | 'ko' | 'info') => void;
}

interface DeviceFormState {
  name: string;
  type: DeviceKind;
  chassisLayout: ChassisLayout;
  method: ConnectionMethod;
  host: string;
  port: number;
  comPort: string;
  baud: number;
  username: string;
  password: string;
  clearPassword: boolean;
  enablePassword: string;
  clearEnablePassword: boolean;
  sshLegacyAlgorithms: boolean;
}

function deviceToForm(dev: DevicePublicDTO): DeviceFormState {
  return {
    name: dev.name,
    type: dev.type,
    chassisLayout: dev.chassisLayout,
    method: dev.method,
    host: dev.host,
    port: dev.port,
    comPort: dev.comPort,
    baud: dev.baud,
    username: dev.username,
    password: '',
    clearPassword: false,
    enablePassword: '',
    clearEnablePassword: false,
    sshLegacyAlgorithms: dev.sshLegacyAlgorithms,
  };
}

const EMPTY_NEW_DEVICE: DeviceFormState = {
  name: '',
  type: 'ios_switch',
  chassisLayout: 'switch_24_2g_2sfp',
  method: 'telnet',
  host: '192.168.1.3',
  port: 23,
  comPort: '',
  baud: 9600,
  username: '',
  password: '',
  clearPassword: false,
  enablePassword: '',
  clearEnablePassword: false,
  sshLegacyAlgorithms: true,
};

export function SettingsPage({
  state,
  authStatus,
  onRefreshState,
  onRefreshAuth,
  onToast,
}: SettingsPageProps) {
  const [demoMode, setDemoMode] = useState(state.settings.demoMode);
  const [autoSave, setAutoSave] = useState(state.settings.autoSave);
  const [autoBackup, setAutoBackup] = useState(state.settings.autoBackup);
  const [lanAccessEnabled, setLanAccessEnabled] = useState(state.settings.lanAccessEnabled);
  const [lanPassword, setLanPassword] = useState('');
  const [savingGlobal, setSavingGlobal] = useState(false);

  const [serialPorts, setSerialPorts] = useState<SerialPortDTO[]>([]);
  const [editingDevice, setEditingDevice] = useState<DevicePublicDTO | null>(null);
  const [editForm, setEditForm] = useState<DeviceFormState>(EMPTY_NEW_DEVICE);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newForm, setNewForm] = useState<DeviceFormState>(EMPTY_NEW_DEVICE);
  const [savingDevice, setSavingDevice] = useState(false);

  useEffect(() => {
    setDemoMode(state.settings.demoMode);
    setAutoSave(state.settings.autoSave);
    setAutoBackup(state.settings.autoBackup);
    setLanAccessEnabled(state.settings.lanAccessEnabled);
  }, [state.settings]);

  async function scanSerial() {
    const res = await api.getSerialPorts();
    if (res.ok && res.data) {
      setSerialPorts(res.data);
    }
  }

  useEffect(() => {
    void scanSerial();
  }, []);

  async function saveGlobalSettings(e: FormEvent) {
    e.preventDefault();
    setSavingGlobal(true);
    const payload: Record<string, unknown> = {
      demoMode,
      autoSave,
      autoBackup,
      lanAccessEnabled,
    };
    if (lanPassword.trim()) {
      payload.lanPassword = lanPassword.trim();
    }
    const res = await api.updateSettings(payload);
    setSavingGlobal(false);
    if (res.ok) {
      setLanPassword('');
      await onRefreshState();
      await onRefreshAuth();
      onToast('Paramètres généraux enregistrés.', 'ok');
    } else {
      onToast(res.error ?? "Impossible d'enregistrer les paramètres.", 'ko');
    }
  }

  async function handleSaveEditedDevice(e: FormEvent) {
    e.preventDefault();
    if (!editingDevice) return;
    setSavingDevice(true);
    const res = await api.updateDevice(editingDevice.id, { ...editForm });
    setSavingDevice(false);
    if (res.ok) {
      setEditingDevice(null);
      await onRefreshState();
      onToast('Appareil mis à jour.', 'ok');
    } else {
      onToast(res.error ?? 'Échec de la mise à jour.', 'ko');
    }
  }

  async function handleAddDevice(e: FormEvent) {
    e.preventDefault();
    setSavingDevice(true);
    const res = await api.createDevice({ ...newForm });
    setSavingDevice(false);
    if (res.ok) {
      setShowAddModal(false);
      setNewForm(EMPTY_NEW_DEVICE);
      await onRefreshState();
      onToast('Nouvel appareil ajouté au parc.', 'ok');
    } else {
      onToast(res.error ?? "Impossible d'ajouter l'appareil.", 'ko');
    }
  }

  async function handleDeleteDevice(dev: DevicePublicDTO) {
    if (
      !window.confirm(
        `Supprimer « ${dev.name} » et ses sauvegardes associées de l'application ?`,
      )
    ) {
      return;
    }
    const res = await api.deleteDevice(dev.id);
    if (res.ok) {
      await onRefreshState();
      onToast(`Appareil « ${dev.name} » supprimé.`, 'ok');
    } else {
      onToast(res.error ?? 'Suppression impossible.', 'ko');
    }
  }

  async function handleShutdown() {
    if (!window.confirm("Arrêter le serveur local du Gestionnaire Réseau ?")) {
      return;
    }
    await api.shutdown();
    onToast("Serveur arrêté. Utilisez l'icône du Bureau pour le relancer.", 'info');
  }

  function renderDeviceFormFields(
    form: DeviceFormState,
    setForm: (updater: (prev: DeviceFormState) => DeviceFormState) => void,
    existing?: DevicePublicDTO | null,
  ) {
    return (
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Nom affiché</label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="ex. Switch Bureau"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Type d&apos;appareil Cisco
            </label>
            <select
              value={form.type}
              onChange={(e) => {
                const nextType = e.target.value as DeviceKind;
                setForm((p) => ({
                  ...p,
                  type: nextType,
                  chassisLayout: state.kinds[nextType].defaultChassis,
                  method: !state.kinds[nextType].supportsSsh && p.method === 'ssh' ? 'telnet' : p.method,
                }));
              }}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {Object.values(state.kinds).map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Disposition physique des ports (façade graphique)
          </label>
          <select
            value={form.chassisLayout}
            onChange={(e) =>
              setForm((p) => ({ ...p, chassisLayout: e.target.value as ChassisLayout }))
            }
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            {Object.values(state.chassisLayouts).map((layout) => (
              <option key={layout.id} value={layout.id}>
                {layout.label}
              </option>
            ))}
          </select>
          <p className="mt-1 text-[11px] text-slate-500">
            {state.chassisLayouts[form.chassisLayout]?.description}
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Méthode</label>
            <select
              value={form.method}
              onChange={(e) => {
                const m = e.target.value as ConnectionMethod;
                setForm((p) => ({
                  ...p,
                  method: m,
                  port: m === 'ssh' ? 22 : m === 'telnet' ? 23 : p.port,
                }));
              }}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="telnet">Réseau (Telnet)</option>
              {state.kinds[form.type].supportsSsh ? (
                <option value="ssh">Réseau chiffré (SSH)</option>
              ) : null}
              <option value="serial">Câble console (port COM)</option>
            </select>
          </div>

          {form.method === 'serial' ? (
            <>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">Port COM</label>
                  <button
                    type="button"
                    onClick={scanSerial}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600"
                  >
                    <RefreshCw className="h-3 w-3" /> Détecter
                  </button>
                </div>
                <input
                  type="text"
                  list="com-ports-list"
                  value={form.comPort}
                  onChange={(e) => setForm((p) => ({ ...p, comPort: e.target.value }))}
                  placeholder="COM3"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
                <datalist id="com-ports-list">
                  {serialPorts.map((p) => (
                    <option key={p.device} value={p.device}>
                      {p.description}
                    </option>
                  ))}
                </datalist>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Vitesse (bauds)
                </label>
                <input
                  type="number"
                  value={form.baud}
                  onChange={(e) => setForm((p) => ({ ...p, baud: Number(e.target.value) || 9600 }))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Adresse IP</label>
                <input
                  type="text"
                  value={form.host}
                  onChange={(e) => setForm((p) => ({ ...p, host: e.target.value }))}
                  placeholder="192.168.1.1"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Port TCP</label>
                <input
                  type="number"
                  value={form.port}
                  onChange={(e) => setForm((p) => ({ ...p, port: Number(e.target.value) || 23 }))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Utilisateur (si SSH / login local)
            </label>
            <input
              type="text"
              value={form.username}
              onChange={(e) => setForm((p) => ({ ...p, username: e.target.value }))}
              placeholder="admin"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Mot de passe connexion
            </label>
            <input
              type="password"
              value={form.password}
              onChange={(e) =>
                setForm((p) => ({ ...p, password: e.target.value, clearPassword: false }))
              }
              placeholder={existing?.hasPassword ? '•••••••• (enregistré)' : 'Aucun'}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Mot de passe admin (enable)
            </label>
            <input
              type="password"
              value={form.enablePassword}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  enablePassword: e.target.value,
                  clearEnablePassword: false,
                }))
              }
              placeholder={existing?.hasEnablePassword ? '•••••••• (enregistré)' : 'Aucun'}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        {form.method === 'ssh' ? (
          <label className="flex cursor-pointer items-center gap-2.5 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={form.sshLegacyAlgorithms}
              onChange={(e) =>
                setForm((p) => ({ ...p, sshLegacyAlgorithms: e.target.checked }))
              }
            />
            <span>
              <b>Compatibilité SSH legacy (Cisco 1921 IOS 15.x)</b> : autorise{' '}
              <code>diffie-hellman-group1-sha1</code> / <code>ssh-rsa</code> en repli pour les anciens routeurs.
            </span>
          </label>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* General & LAN Access Settings */}
      <form
        onSubmit={saveGlobalSettings}
        className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
      >
        <div>
          <h1 className="text-xl font-bold text-slate-900">Paramètres généraux</h1>
          <p className="mt-1 text-sm text-slate-500">
            Tous les mots de passe des appareils sont chiffrés localement (DPAPI Windows).
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-4 hover:bg-slate-50">
            <input
              type="checkbox"
              checked={demoMode}
              onChange={(e) => setDemoMode(e.target.checked)}
              className="mt-1"
            />
            <div>
              <div className="text-sm font-semibold text-slate-900">Mode démonstration</div>
              <div className="text-xs text-slate-500">
                Simule les appareils pour tester sans risque. Décochez pour piloter le vrai matériel.
              </div>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-4 hover:bg-slate-50">
            <input
              type="checkbox"
              checked={autoSave}
              onChange={(e) => setAutoSave(e.target.checked)}
              className="mt-1"
            />
            <div>
              <div className="text-sm font-semibold text-slate-900">Enregistrement automatique</div>
              <div className="text-xs text-slate-500">
                Exécute automatiquement <code>write memory</code> après chaque réglage sur le Cisco 1921.
              </div>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-4 hover:bg-slate-50">
            <input
              type="checkbox"
              checked={autoBackup}
              onChange={(e) => setAutoBackup(e.target.checked)}
              className="mt-1"
            />
            <div>
              <div className="text-sm font-semibold text-slate-900">Sauvegarde quotidienne</div>
              <div className="text-xs text-slate-500">
                Copie la configuration de chaque appareil réel toutes les 24 heures.
              </div>
            </div>
          </label>
        </div>

        {/* Optional LAN Access */}
        <div className="rounded-2xl border border-blue-200 bg-blue-50/40 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={lanAccessEnabled}
                onChange={(e) => setLanAccessEnabled(e.target.checked)}
                className="mt-1"
              />
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Globe className="h-4 w-4 text-blue-600" /> Autoriser l&apos;accès depuis le réseau local (téléphone / autre PC)
                </div>
                <p className="mt-0.5 text-xs text-slate-600">
                  Par défaut l&apos;application répond uniquement sur ce PC (127.0.0.1). En activant cette option, un mot de passe d&apos;accès est obligatoire.
                </p>
              </div>
            </label>
          </div>

          {lanAccessEnabled ? (
            <div className="mt-4 space-y-3 border-t border-blue-200/70 pt-3">
              <div className="max-w-md">
                <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <Lock className="h-3.5 w-3.5" /> Mot de passe d&apos;accès LAN (8 caractères min.)
                </label>
                <input
                  type="password"
                  value={lanPassword}
                  onChange={(e) => setLanPassword(e.target.value)}
                  placeholder={
                    state.settings.hasLanPassword
                      ? 'Déjà défini — laissez vide pour conserver'
                      : 'Choisissez un mot de passe fort'
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              {authStatus && authStatus.lanAddresses.length > 0 ? (
                <div className="text-xs text-slate-600">
                  Adresses locales de ce PC :{' '}
                  {authStatus.lanAddresses.map((ip) => (
                    <code
                      key={ip}
                      className="mr-2 rounded bg-white px-2 py-0.5 font-mono text-blue-700 ring-1 ring-blue-200"
                    >
                      http://{ip}:{authStatus.port}
                    </code>
                  ))}
                </div>
              ) : null}
              {state.settings.lanRestartRequired ? (
                <div className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 ring-1 ring-amber-200">
                  Redémarrez l&apos;application une fois pour appliquer le changement d&apos;interface d&apos;écoute réseau.
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="submit"
            disabled={savingGlobal}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {savingGlobal ? 'Enregistrement…' : 'Enregistrer les paramètres'}
          </button>

          <button
            type="button"
            onClick={handleShutdown}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
          >
            <Power className="h-3.5 w-3.5" /> Fermer l&apos;application
          </button>
        </div>
      </form>

      {/* Dynamic Fleet Management */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Parc d&apos;appareils Cisco</h2>
            <p className="text-xs text-slate-500">
              Configurez vos équipements, leur façade physique et ajoutez d&apos;autres routeurs ou switchs à tout moment.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setNewForm(EMPTY_NEW_DEVICE);
              setShowAddModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" /> Ajouter un appareil
          </button>
        </div>

        <div className="space-y-3">
          {state.devices.map((dev) => (
            <div
              key={dev.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900">{dev.name}</span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                    {state.kinds[dev.type].label}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {dev.method === 'serial'
                    ? `Câble console (${dev.comPort || 'COM non défini'} · ${dev.baud} bauds)`
                    : `${dev.method.toUpperCase()} · ${dev.host || 'sans IP'}:${dev.port}`}
                  {' · '}Façade : {state.chassisLayouts[dev.chassisLayout]?.label}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditForm(deviceToForm(dev));
                    setEditingDevice(dev);
                  }}
                  className="rounded-xl border border-slate-200 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Modifier
                </button>
                {state.devices.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => void handleDeleteDevice(dev)}
                    className="rounded-xl border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"
                    title="Supprimer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Edit Device Modal */}
      {editingDevice ? (
        <Modal
          title={`Configurer « ${editingDevice.name} »`}
          icon={<Shield className="h-5 w-5" />}
          size="lg"
          onClose={() => setEditingDevice(null)}
        >
          <form onSubmit={handleSaveEditedDevice} className="space-y-5">
            {renderDeviceFormFields(editForm, setEditForm, editingDevice)}
            <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={() => setEditingDevice(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingDevice}
                className="rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                {savingDevice ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {/* Add Device Modal */}
      {showAddModal ? (
        <Modal
          title="Ajouter un équipement Cisco"
          icon={<Plus className="h-5 w-5" />}
          size="lg"
          onClose={() => setShowAddModal(false)}
        >
          <form onSubmit={handleAddDevice} className="space-y-5">
            {renderDeviceFormFields(newForm, setNewForm, null)}
            <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingDevice}
                className="rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                {savingDevice ? 'Ajout…' : 'Ajouter au parc'}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
