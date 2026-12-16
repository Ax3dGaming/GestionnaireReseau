import type { ChassisLayout, DeviceKind, InterfaceInfoDTO } from '@gr/shared';

interface ChassisPanelProps {
  layout: ChassisLayout;
  kind: DeviceKind;
  hostname: string;
  model: string;
  interfaces: InterfaceInfoDTO[];
  onSelectPort: (iface: InterfaceInfoDTO) => void;
}

function portTooltip(iface: InterfaceInfoDTO): string {
  const parts = [`${iface.name} — ${iface.stateText}`];
  if (iface.ip) parts.push(`IP : ${iface.ip}`);
  if (iface.vlan) parts.push(`VLAN ${iface.vlan}`);
  if (iface.description) parts.push(iface.description);
  return parts.join(' · ');
}

function ledClass(state: InterfaceInfoDTO['state']): string {
  if (state === 'up') return 'led-up';
  if (state === 'disabled') return 'led-disabled';
  return 'led-down';
}

function Rj45Port({
  iface,
  displayLabel,
  isGigabit = false,
  wide = false,
  onClick,
}: {
  iface: InterfaceInfoDTO | null;
  displayLabel: string;
  isGigabit?: boolean;
  wide?: boolean;
  onClick?: () => void;
}) {
  if (!iface) {
    return (
      <div
        className={`flex flex-col items-center justify-center rounded-lg border border-slate-700/60 bg-slate-800/40 ${
          wide ? 'h-16 w-28' : 'h-14 w-11'
        } opacity-40`}
      >
        <div className="h-5 w-6 rounded-xs border border-slate-600 bg-slate-900/80" />
        <span className="mt-1 text-[10px] font-semibold text-slate-500">{displayLabel}</span>
      </div>
    );
  }

  const borderState =
    iface.state === 'up'
      ? 'border-emerald-500/60 hover:border-emerald-400'
      : iface.state === 'disabled'
        ? 'border-rose-500/50 hover:border-rose-400'
        : 'border-slate-600/80 hover:border-blue-400';

  return (
    <button
      type="button"
      onClick={onClick}
      title={portTooltip(iface)}
      className={`group relative flex flex-col items-center justify-between rounded-lg border bg-slate-900/90 p-1.5 text-white transition duration-150 hover:-translate-y-0.5 hover:bg-slate-800 ${borderState} ${
        wide ? 'h-16 min-w-[7.5rem] px-3' : 'h-14 w-11'
      }`}
    >
      <div className="flex w-full items-center justify-between">
        <span className={`h-2 w-2 rounded-full ${ledClass(iface.state)}`} />
        {isGigabit ? (
          <span className="rounded bg-amber-500/20 px-1 text-[8px] font-bold text-amber-300">
            1G
          </span>
        ) : iface.vlan && iface.vlan > 1 ? (
          <span className="rounded bg-blue-500/25 px-1 text-[8px] font-bold text-blue-300">
            V{iface.vlan}
          </span>
        ) : null}
      </div>

      {/* Stylized RJ-45 jack socket */}
      <div className="flex h-5 w-7 flex-col items-center justify-end rounded-xs border border-slate-600 bg-slate-950 p-0.5">
        <div className="flex w-full justify-around px-0.5">
          <span className="h-1.5 w-[1.5px] bg-amber-400/70" />
          <span className="h-1.5 w-[1.5px] bg-amber-400/70" />
          <span className="h-1.5 w-[1.5px] bg-amber-400/70" />
          <span className="h-1.5 w-[1.5px] bg-amber-400/70" />
        </div>
        <div className="mt-0.5 h-1 w-3 rounded-t-xs bg-slate-700" />
      </div>

      <span className="truncate text-[10px] font-bold tracking-tight text-slate-200 group-hover:text-white">
        {displayLabel}
      </span>
    </button>
  );
}

function SfpPort({
  iface,
  displayLabel,
  onClick,
}: {
  iface: InterfaceInfoDTO | null;
  displayLabel: string;
  onClick?: () => void;
}) {
  if (!iface) {
    return (
      <div className="flex h-14 w-16 flex-col items-center justify-center rounded-lg border border-dashed border-slate-600/70 bg-slate-900/40 opacity-45">
        <div className="h-5 w-10 rounded-xs border border-slate-600 bg-slate-950" />
        <span className="mt-1 text-[10px] font-semibold text-slate-500">{displayLabel} SFP</span>
      </div>
    );
  }

  const borderState =
    iface.state === 'up'
      ? 'border-emerald-400/80 hover:border-emerald-300'
      : iface.state === 'disabled'
        ? 'border-rose-500/60 hover:border-rose-400'
        : 'border-cyan-500/45 hover:border-cyan-300';

  return (
    <button
      type="button"
      onClick={onClick}
      title={portTooltip(iface)}
      className={`group relative flex h-14 w-16 flex-col items-center justify-between rounded-lg border bg-slate-900/95 p-1.5 text-white transition duration-150 hover:-translate-y-0.5 hover:bg-slate-800 ${borderState}`}
    >
      <div className="flex w-full items-center justify-between">
        <span className={`h-2 w-2 rounded-full ${ledClass(iface.state)}`} />
        <span className="rounded bg-cyan-500/20 px-1 text-[8px] font-bold tracking-wider text-cyan-300">
          SFP
        </span>
      </div>

      {/* Metallic SFP cage visual */}
      <div className="flex h-5 w-11 items-center justify-between rounded-xs border border-slate-500 bg-gradient-to-b from-slate-800 to-slate-950 px-1.5">
        <span className="h-2.5 w-2.5 rounded-xs border border-slate-600 bg-black" />
        <span className="h-2.5 w-2.5 rounded-xs border border-slate-600 bg-black" />
      </div>

      <span className="text-[10px] font-bold text-cyan-100 group-hover:text-white">
        {displayLabel}
      </span>
    </button>
  );
}

function extractTrailingNumber(iface: InterfaceInfoDTO): number | null {
  if (/^\d+$/.test(iface.label)) {
    return Number(iface.label);
  }
  const m = /(\d+)$/.exec(iface.short) ?? /(\d+)$/.exec(iface.name);
  return m?.[1] ? Number(m[1]) : null;
}

/**
 * Maps physical switch interfaces into the exact 28-port user layout:
 * - Top row:    1..12
 * - Bottom row: 13..24
 * - Gigabit:    25 (top), 26 (bottom)
 * - SFP:        27 (top), 28 (bottom)
 */
function mapPortsFor24Plus2GPlus2Sfp(physical: InterfaceInfoDTO[]): {
  topRow: Array<{ slot: number; iface: InterfaceInfoDTO | null }>;
  bottomRow: Array<{ slot: number; iface: InterfaceInfoDTO | null }>;
  gig25: InterfaceInfoDTO | null;
  gig26: InterfaceInfoDTO | null;
  sfp27: InterfaceInfoDTO | null;
  sfp28: InterfaceInfoDTO | null;
  extras: InterfaceInfoDTO[];
} {
  const bySlot = new Map<number, InterfaceInfoDTO>();
  const remaining: InterfaceInfoDTO[] = [];

  // Pass 1: place explicit FastEthernet / Ethernet 1..24 ports first (for hybrid 2960/Cat1900)
  for (const iface of physical) {
    const num = extractTrailingNumber(iface);
    const isLegacyAccess =
      (/^(?:Fa|Et|Ethernet|FastEthernet)/i.test(iface.short) || /^(?:Fa|Et)/i.test(iface.name)) &&
      iface.mediaKind !== 'sfp' &&
      iface.label !== 'A' &&
      iface.label !== 'B' &&
      iface.label !== 'AUI';

    if (isLegacyAccess && num !== null && num >= 1 && num <= 24 && !bySlot.has(num)) {
      bySlot.set(num, iface);
    } else {
      remaining.push(iface);
    }
  }

  // Pass 2: place Gigabit/SFP ports numbered 1..28 (e.g., Cisco SG250/SG350 gi1..gi28) into exact slots
  const unassignedUplinks: InterfaceInfoDTO[] = [];
  for (const iface of remaining) {
    const num = extractTrailingNumber(iface);
    if (num !== null && num >= 1 && num <= 28 && !bySlot.has(num)) {
      bySlot.set(num, iface);
    } else if (iface.label === 'A' && !bySlot.has(25)) {
      bySlot.set(25, iface);
    } else if (iface.label === 'B' && !bySlot.has(26)) {
      bySlot.set(26, iface);
    } else {
      unassignedUplinks.push(iface);
    }
  }

  // Pass 3: place any remaining uplinks (e.g., 2960 Gi0/1..Gi0/4) into 25..28
  for (const slot of [25, 26, 27, 28]) {
    if (!bySlot.has(slot) && unassignedUplinks.length > 0) {
      bySlot.set(slot, unassignedUplinks.shift()!);
    }
  }

  const topRow = Array.from({ length: 12 }, (_, idx) => ({
    slot: idx + 1,
    iface: bySlot.get(idx + 1) ?? null,
  }));
  const bottomRow = Array.from({ length: 12 }, (_, idx) => ({
    slot: idx + 13,
    iface: bySlot.get(idx + 13) ?? null,
  }));

  return {
    topRow,
    bottomRow,
    gig25: bySlot.get(25) ?? null,
    gig26: bySlot.get(26) ?? null,
    sfp27: bySlot.get(27) ?? null,
    sfp28: bySlot.get(28) ?? null,
    extras: unassignedUplinks,
  };
}

export function ChassisPanel({
  layout,
  kind,
  hostname,
  model,
  interfaces,
  onSelectPort,
}: ChassisPanelProps) {
  const physical = interfaces.filter((i) => i.physical);

  if (layout === 'switch_24_2g_2sfp') {
    const mapped = mapPortsFor24Plus2GPlus2Sfp(physical);
    return (
      <div className="space-y-3">
        <div className="chassis-metal overflow-x-auto rounded-2xl border border-slate-700 p-4 text-white">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-700/70 pb-2.5">
            <div className="flex items-center gap-3">
              <span className="rounded-md bg-blue-600/25 px-2 py-0.5 text-xs font-bold tracking-wide text-blue-300 ring-1 ring-blue-500/40">
                CISCO
              </span>
              <span className="text-sm font-semibold text-slate-100">{hostname}</span>
              <span className="text-xs text-slate-400">{model || 'Switch 28 ports'}</span>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-400">
              <span className="flex items-center gap-1.5">
                <span className="led-up h-2 w-2 rounded-full" /> PWR
              </span>
              <span className="flex items-center gap-1.5">
                <span className="led-up h-2 w-2 rounded-full" /> SYS
              </span>
              <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                FAÇADE AVANT
              </span>
            </div>
          </div>

          <div className="flex min-w-max items-stretch gap-5">
            {/* Block 1: 24 ports (1-12 top, 13-24 bottom) */}
            <div className="rounded-xl border border-slate-700/80 bg-slate-950/50 p-3">
              <div className="mb-2 flex items-center justify-between text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                <span>Ports 1 – 12 (haut) / 13 – 24 (bas)</span>
                <span className="text-slate-500">RJ-45</span>
              </div>
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  {mapped.topRow.slice(0, 6).map(({ slot, iface }) => (
                    <Rj45Port
                      key={slot}
                      iface={iface}
                      displayLabel={String(slot)}
                      onClick={() => iface && onSelectPort(iface)}
                    />
                  ))}
                  <div className="mx-1 h-10 w-px bg-slate-700/70" />
                  {mapped.topRow.slice(6, 12).map(({ slot, iface }) => (
                    <Rj45Port
                      key={slot}
                      iface={iface}
                      displayLabel={String(slot)}
                      onClick={() => iface && onSelectPort(iface)}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  {mapped.bottomRow.slice(0, 6).map(({ slot, iface }) => (
                    <Rj45Port
                      key={slot}
                      iface={iface}
                      displayLabel={String(slot)}
                      onClick={() => iface && onSelectPort(iface)}
                    />
                  ))}
                  <div className="mx-1 h-10 w-px bg-slate-700/70" />
                  {mapped.bottomRow.slice(6, 12).map(({ slot, iface }) => (
                    <Rj45Port
                      key={slot}
                      iface={iface}
                      displayLabel={String(slot)}
                      onClick={() => iface && onSelectPort(iface)}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Block 2: 2 Gigabit RJ-45 ports (25 top, 26 bottom) */}
            <div className="flex flex-col justify-between rounded-xl border border-amber-500/30 bg-slate-950/60 p-3">
              <div className="mb-2 text-center text-[10px] font-semibold tracking-wider text-amber-300 uppercase">
                Gigabit
              </div>
              <div className="flex flex-col items-center gap-2">
                <Rj45Port
                  iface={mapped.gig25}
                  displayLabel="25"
                  isGigabit
                  onClick={() => mapped.gig25 && onSelectPort(mapped.gig25)}
                />
                <Rj45Port
                  iface={mapped.gig26}
                  displayLabel="26"
                  isGigabit
                  onClick={() => mapped.gig26 && onSelectPort(mapped.gig26)}
                />
              </div>
            </div>

            {/* Block 3: 2 SFP fiber ports (27 top, 28 bottom) */}
            <div className="flex flex-col justify-between rounded-xl border border-cyan-500/35 bg-slate-950/60 p-3">
              <div className="mb-2 text-center text-[10px] font-semibold tracking-wider text-cyan-300 uppercase">
                SFP Fibre
              </div>
              <div className="flex flex-col items-center gap-2">
                <SfpPort
                  iface={mapped.sfp27}
                  displayLabel="27"
                  onClick={() => mapped.sfp27 && onSelectPort(mapped.sfp27)}
                />
                <SfpPort
                  iface={mapped.sfp28}
                  displayLabel="28"
                  onClick={() => mapped.sfp28 && onSelectPort(mapped.sfp28)}
                />
              </div>
            </div>
          </div>

          {mapped.extras.length > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-700/60 pt-2.5">
              <span className="text-[10px] font-semibold text-slate-400 uppercase">
                Autres interfaces :
              </span>
              {mapped.extras.map((iface) => (
                <Rj45Port
                  key={iface.name}
                  iface={iface}
                  displayLabel={iface.label}
                  wide
                  onClick={() => onSelectPort(iface)}
                />
              ))}
            </div>
          ) : null}
        </div>

        {/* Rear strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-100 px-4 py-2 text-xs text-slate-600">
          <span className="font-semibold text-slate-700">Face arrière</span>
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-sky-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-800">
              CONSOLE (RJ-45 bleu)
            </span>
            <span className="rounded-md bg-slate-200 px-2 py-0.5 font-mono text-[11px] text-slate-700">
              AC 100–240V
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (layout === 'cisco_1921' || kind === 'ios_router') {
    const ge00 = physical.find((i) => i.short === 'Gi0/0') ?? physical[0] ?? null;
    const ge01 = physical.find((i) => i.short === 'Gi0/1') ?? physical[1] ?? null;
    const extras = physical.filter((i) => i !== ge00 && i !== ge01);

    return (
      <div className="space-y-3">
        {/* Front LED strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-xs text-slate-200">
          <div className="flex items-center gap-2.5">
            <span className="rounded bg-blue-600/30 px-2 py-0.5 text-[11px] font-bold text-blue-300">
              CISCO 1921 ISR
            </span>
            <span className="font-semibold">{hostname}</span>
            <span className="text-slate-400">· Façade avant (voyants uniquement)</span>
          </div>
          <div className="flex items-center gap-4 font-mono text-[11px]">
            <span className="flex items-center gap-1.5">
              <span className="led-up h-2 w-2 rounded-full" /> SYS
            </span>
            <span className="flex items-center gap-1.5">
              <span className="led-up h-2 w-2 rounded-full" /> ACT
            </span>
            <span className="flex items-center gap-1.5">
              <span className="led-down h-2 w-2 rounded-full" /> PoE
            </span>
          </div>
        </div>

        {/* Authentic Cisco 1921 Rear Panel */}
        <div className="chassis-metal overflow-x-auto rounded-2xl border border-slate-700 p-4 text-white">
          <div className="mb-3 flex items-center justify-between border-b border-slate-700/70 pb-2">
            <span className="text-xs font-semibold tracking-wider text-slate-300 uppercase">
              Face arrière — Connectique Cisco 1921
            </span>
            <span className="text-[11px] text-slate-400">Cliquez sur un port Gigabit pour le gérer</span>
          </div>

          <div className="flex min-w-max items-stretch gap-3">
            {/* Power */}
            <div className="flex flex-col items-center justify-center rounded-xl border border-slate-700 bg-slate-950/60 px-3 py-2 text-center">
              <span className="text-[10px] font-bold text-slate-400">ALIM</span>
              <div className="my-1.5 flex h-8 w-10 items-center justify-center rounded border border-slate-600 bg-slate-900 font-mono text-[10px] text-slate-300">
                IEC
              </div>
              <span className="text-[9px] text-emerald-400">ON</span>
            </div>

            {/* EHWIC 1 & 0 slots */}
            <div className="flex gap-2">
              {['EHWIC 1', 'EHWIC 0'].map((slot) => (
                <div
                  key={slot}
                  className="flex w-28 flex-col items-center justify-center rounded-xl border border-dashed border-slate-600/80 bg-slate-950/40 p-2 text-center"
                >
                  <span className="text-[10px] font-semibold text-slate-400">{slot}</span>
                  <span className="mt-1 text-[10px] text-slate-500">Emplacement libre</span>
                </div>
              ))}
            </div>

            {/* Fixed GigabitEthernet 0/1 and 0/0 */}
            <div className="flex flex-col rounded-xl border border-blue-500/40 bg-slate-950/70 p-2.5">
              <span className="mb-2 text-center text-[10px] font-semibold tracking-wider text-blue-300 uppercase">
                Ports Gigabit Ethernet
              </span>
              <div className="flex items-center gap-2.5">
                {[ge01, ge00].map((iface, idx) => (
                  <div key={iface?.name ?? idx} className="flex flex-col items-center">
                    <Rj45Port
                      iface={iface}
                      displayLabel={iface ? iface.short : idx === 0 ? 'Gi0/1' : 'Gi0/0'}
                      isGigabit
                      wide
                      onClick={() => iface && onSelectPort(iface)}
                    />
                    <span className="mt-1 font-mono text-[10px] text-slate-300">
                      {iface?.ip ?? 'Sans IP'}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* AUX + Console */}
            <div className="flex flex-col justify-between rounded-xl border border-sky-500/35 bg-slate-950/60 p-2.5">
              <span className="mb-2 text-center text-[10px] font-semibold tracking-wider text-sky-300 uppercase">
                Administration
              </span>
              <div className="flex items-center gap-2">
                <div className="flex h-16 w-16 flex-col items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-center">
                  <div className="h-4 w-6 rounded-xs border border-slate-600 bg-black" />
                  <span className="mt-1.5 text-[10px] font-bold text-slate-400">AUX</span>
                </div>
                <div className="flex h-16 w-20 flex-col items-center justify-center rounded-lg border border-sky-500/50 bg-sky-950/60 text-center">
                  <div className="h-4 w-6 rounded-xs border border-sky-400 bg-sky-900/70" />
                  <span className="mt-1.5 text-[10px] font-bold text-sky-300">CONSOLE</span>
                </div>
              </div>
            </div>
          </div>

          {extras.length > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-700/60 pt-2.5">
              <span className="text-[10px] font-semibold text-slate-400 uppercase">
                Modules / Ports additionnels :
              </span>
              {extras.map((iface) => (
                <Rj45Port
                  key={iface.name}
                  iface={iface}
                  displayLabel={iface.short}
                  wide
                  onClick={() => onSelectPort(iface)}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  if (layout === 'cat1900_classic' || layout === 'ios_switch_24') {
    const numbered = physical.filter((i) => /^\d+$/.test(i.label) || /^Fa|^Et/.test(i.short));
    const aui = physical.find((i) => i.mediaKind === 'aui' || i.label === 'AUI') ?? null;
    const uplinks = physical.filter((i) => !numbered.includes(i) && i !== aui);
    const top = numbered.filter((_, idx) => idx % 2 === 0);
    const bot = numbered.filter((_, idx) => idx % 2 === 1);

    return (
      <div className="space-y-3">
        <div className="chassis-metal overflow-x-auto rounded-2xl border border-slate-700 p-4 text-white">
          <div className="mb-3 flex items-center justify-between border-b border-slate-700/70 pb-2">
            <span className="text-sm font-semibold">{hostname} · {model}</span>
            <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
              IMPAIRS HAUT / PAIRS BAS
            </span>
          </div>
          <div className="flex min-w-max items-stretch gap-4">
            <div className="space-y-2 rounded-xl border border-slate-700/80 bg-slate-950/50 p-3">
              <div className="flex gap-1.5">
                {top.map((iface) => (
                  <Rj45Port
                    key={iface.name}
                    iface={iface}
                    displayLabel={iface.label.includes('/') ? iface.label.split('/').pop()! : iface.label}
                    onClick={() => onSelectPort(iface)}
                  />
                ))}
              </div>
              <div className="flex gap-1.5">
                {bot.map((iface) => (
                  <Rj45Port
                    key={iface.name}
                    iface={iface}
                    displayLabel={iface.label.includes('/') ? iface.label.split('/').pop()! : iface.label}
                    onClick={() => onSelectPort(iface)}
                  />
                ))}
              </div>
            </div>
            {uplinks.length > 0 ? (
              <div className="flex flex-col justify-center gap-2 rounded-xl border border-amber-500/35 bg-slate-950/60 p-3">
                <span className="text-center text-[10px] font-semibold text-amber-300 uppercase">
                  Uplinks
                </span>
                <div className="flex gap-2">
                  {uplinks.map((iface) =>
                    iface.mediaKind === 'sfp' ? (
                      <SfpPort
                        key={iface.name}
                        iface={iface}
                        displayLabel={iface.label}
                        onClick={() => onSelectPort(iface)}
                      />
                    ) : (
                      <Rj45Port
                        key={iface.name}
                        iface={iface}
                        displayLabel={iface.label}
                        isGigabit={iface.mediaKind === 'gigabit'}
                        onClick={() => onSelectPort(iface)}
                      />
                    ),
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
        {aui ? (
          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-100 px-4 py-2 text-xs text-slate-700">
            <span className="font-semibold">Face arrière</span>
            <button
              type="button"
              onClick={() => onSelectPort(aui)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs font-semibold hover:border-blue-400"
            >
              AUI ({aui.stateText})
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="chassis-metal overflow-x-auto rounded-2xl border border-slate-700 p-4 text-white">
      <div className="flex flex-wrap gap-2">
        {physical.map((iface) => (
          <Rj45Port
            key={iface.name}
            iface={iface}
            displayLabel={iface.label}
            wide
            onClick={() => onSelectPort(iface)}
          />
        ))}
      </div>
    </div>
  );
}
