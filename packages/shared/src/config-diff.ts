export type DiffLineType = 'equal' | 'added' | 'removed';

export interface DiffLine {
  readonly type: DiffLineType;
  readonly leftLine: number | null;
  readonly rightLine: number | null;
  readonly content: string;
}

export interface ConfigDiffResult {
  readonly lines: readonly DiffLine[];
  readonly stats: {
    readonly added: number;
    readonly removed: number;
    readonly unchanged: number;
  };
}

/**
 * Computes a clean line-by-line LCS diff between two configuration snapshots.
 * Optimized for Cisco running-config files (typically 50–1500 lines).
 */
export function computeConfigDiff(leftText: string, rightText: string): ConfigDiffResult {
  const left = leftText.replace(/\r\n/g, '\n').split('\n');
  const right = rightText.replace(/\r\n/g, '\n').split('\n');

  const n = left.length;
  const m = right.length;

  // Guard memory on abnormally huge configs by falling back to prefix/suffix + linear diff.
  if (n * m > 4_000_000) {
    const lines: DiffLine[] = [];
    const max = Math.max(n, m);
    let added = 0;
    let removed = 0;
    let unchanged = 0;
    for (let i = 0; i < max; i += 1) {
      const l = left[i];
      const r = right[i];
      if (l === r && l !== undefined) {
        lines.push({ type: 'equal', leftLine: i + 1, rightLine: i + 1, content: l });
        unchanged += 1;
      } else {
        if (l !== undefined) {
          lines.push({ type: 'removed', leftLine: i + 1, rightLine: null, content: l });
          removed += 1;
        }
        if (r !== undefined) {
          lines.push({ type: 'added', leftLine: null, rightLine: i + 1, content: r });
          added += 1;
        }
      }
    }
    return { lines, stats: { added, removed, unchanged } };
  }

  // Standard DP table for Longest Common Subsequence.
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    const li = left[i]!;
    for (let j = m - 1; j >= 0; j -= 1) {
      if (li === right[j]) {
        row[j] = nextRow[j + 1]! + 1;
      } else {
        const down = nextRow[j]!;
        const across = row[j + 1]!;
        row[j] = down >= across ? down : across;
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;
  let unchanged = 0;

  while (i < n && j < m) {
    if (left[i] === right[j]) {
      lines.push({ type: 'equal', leftLine: i + 1, rightLine: j + 1, content: left[i]! });
      unchanged += 1;
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      lines.push({ type: 'removed', leftLine: i + 1, rightLine: null, content: left[i]! });
      removed += 1;
      i += 1;
    } else {
      lines.push({ type: 'added', leftLine: null, rightLine: j + 1, content: right[j]! });
      added += 1;
      j += 1;
    }
  }

  while (i < n) {
    lines.push({ type: 'removed', leftLine: i + 1, rightLine: null, content: left[i]! });
    removed += 1;
    i += 1;
  }

  while (j < m) {
    lines.push({ type: 'added', leftLine: null, rightLine: j + 1, content: right[j]! });
    added += 1;
    j += 1;
  }

  return { lines, stats: { added, removed, unchanged } };
}

const SKIP_RESTORE_PATTERNS: readonly RegExp[] = [
  /^!.*$/,
  /^Building configuration/i,
  /^Current configuration/i,
  /^version\s+\d/i,
  /^end\s*$/i,
  /^service timestamps/i,
  /^no service pad/i,
  /^boot-start-marker/i,
  /^boot-end-marker/i,
  /^license udi pid/i,
  /^crypto pki/i,
  /^certificate self-signed/i,
];

/**
 * Extracts executable Cisco configuration commands from a saved running-config
 * for guided 1-click restore. Preserves sub-mode blocks (`interface`, `line`, `ip dhcp pool`, `vlan`)
 * and emits `exit` when leaving indented blocks.
 */
export function extractRestoreCommands(configText: string): {
  commands: string[];
  skippedLines: number;
  warnings: string[];
} {
  const rawLines = configText.replace(/\r\n/g, '\n').split('\n');
  const commands: string[] = [];
  const warnings: string[] = [];
  let skippedLines = 0;
  let inSubBlock = false;
  let inCertificateBlock = false;

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }

    if (inCertificateBlock) {
      if (trimmed.toLowerCase() === 'quit') {
        inCertificateBlock = false;
      }
      skippedLines += 1;
      continue;
    }

    if (/^crypto pki certificate/i.test(trimmed)) {
      inCertificateBlock = true;
      skippedLines += 1;
      continue;
    }

    if (SKIP_RESTORE_PATTERNS.some((re) => re.test(trimmed))) {
      if (trimmed === '!' && inSubBlock) {
        commands.push('exit');
        inSubBlock = false;
      } else {
        skippedLines += 1;
      }
      continue;
    }

    if (/^(enable secret|username\s+\S+.*secret)\s+[579]\s/i.test(trimmed)) {
      warnings.push(
        `Mot de passe déjà chiffré conservé tel quel : « ${trimmed.slice(0, 42)}… »`,
      );
    }

    if (/^ip address\s/i.test(trimmed) || /^interface vlan/i.test(trimmed)) {
      warnings.push(
        "La sauvegarde contient des paramètres d'adresse IP : si l'IP de gestion change, la connexion réseau pourra être interrompue.",
      );
    }

    const isIndented = raw.startsWith(' ') || raw.startsWith('\t');
    if (isIndented) {
      inSubBlock = true;
      commands.push(trimmed);
      continue;
    }

    if (inSubBlock) {
      commands.push('exit');
      inSubBlock = false;
    }

    commands.push(trimmed);
  }

  if (inSubBlock) {
    commands.push('exit');
  }

  const dedupedWarnings = Array.from(new Set(warnings));
  return { commands, skippedLines, warnings: dedupedWarnings };
}
