import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type ServerBundle } from '../src/api/server.js';
import { loadConfig } from '../src/config/env.js';
import { resetSimDevices } from '../src/infrastructure/cisco/simulator-transport.js';

let bundle: ServerBundle;
let tempDir: string;
let csrfToken: string;
let cookieHeader: string;

function extractCookies(setCookie: string | string[] | undefined): Record<string, string> {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const map: Record<string, string> = {};
  for (const raw of list) {
    const first = raw.split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq > 0) {
      map[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
    }
  }
  return map;
}

beforeEach(async () => {
  resetSimDevices();
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gr-v2-api-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    GR_HOST: '127.0.0.1',
    GR_PORT: '0',
    GR_DATA_DIR: tempDir,
    GR_USE_DPAPI: 'false',
  });
  bundle = await createServer(config);

  const authRes = await bundle.app.inject({ method: 'GET', url: '/api/auth/status' });
  const body = authRes.json() as { csrfToken: string };
  const cookies = extractCookies(authRes.headers['set-cookie']);
  csrfToken = cookies.gr_csrf ?? body.csrfToken;
  cookieHeader = `gr_csrf=${csrfToken}`;
});

afterEach(async () => {
  await bundle.stopBackgroundTasks();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function mutatingHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    cookie: cookieHeader,
    'x-csrf-token': csrfToken,
    'content-type': 'application/json',
    ...extra,
  };
}

describe('OWASP security hardening', () => {
  it('sets security headers and rejects DNS rebinding Host headers', async () => {
    const okRes = await bundle.app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { host: 'localhost:8765' },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.headers['x-content-type-options']).toBe('nosniff');
    expect(okRes.headers['x-frame-options']).toBe('DENY');
    expect(okRes.headers['content-security-policy']).toContain("default-src 'self'");

    const rebindRes = await bundle.app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { host: 'evil.attacker.example:8765' },
    });
    expect(rebindRes.statusCode).toBe(403);
  });

  it('blocks mutating requests without a valid CSRF token', async () => {
    const res = await bundle.app.inject({
      method: 'POST',
      url: '/api/devices/router/backup',
      payload: {},
    });
    expect(res.statusCode).toBe(403);
  });

  it('enforces LAN password authentication when LAN mode is enabled', async () => {
    // Enabling LAN access without password must fail
    const badEnable = await bundle.app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: mutatingHeaders(),
      payload: { lanAccessEnabled: true },
    });
    expect(badEnable.statusCode).toBe(400);

    // Enable LAN access with valid password
    const enableRes = await bundle.app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: mutatingHeaders(),
      payload: { lanAccessEnabled: true, lanPassword: 'MonPasswordLan2026!' },
    });
    expect(enableRes.statusCode).toBe(200);

    // Unauthenticated client (without gr_session cookie) is rejected with 401
    const unauthState = await bundle.app.inject({ method: 'GET', url: '/api/state' });
    expect(unauthState.statusCode).toBe(401);

    // Wrong password rejected
    const badLogin = await bundle.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'wrong' },
    });
    expect(badLogin.statusCode).toBe(401);

    // Correct password issues HttpOnly session cookie
    const goodLogin = await bundle.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'MonPasswordLan2026!' },
    });
    expect(goodLogin.statusCode).toBe(200);
    const loginCookies = extractCookies(goodLogin.headers['set-cookie']);
    expect(loginCookies.gr_session).toBeTruthy();

    const authState = await bundle.app.inject({
      method: 'GET',
      url: '/api/state',
      headers: { cookie: `gr_session=${loginCookies.gr_session}` },
    });
    expect(authState.statusCode).toBe(200);
  });
});

describe('Fleet, simulator overview, actions, terminal, backups, diff, restore & diagnostic', () => {
  it('returns 28-port switch overview (1-24 + Gigabit 25/26 + SFP 27/28) and Cisco 1921 overview', async () => {
    const swRes = await bundle.app.inject({ method: 'GET', url: '/api/devices/switch/overview' });
    expect(swRes.statusCode).toBe(200);
    const sw = swRes.json().data;
    expect(sw.interfaces).toHaveLength(28);
    expect(sw.interfaces.find((i: { label: string }) => i.label === '25')?.mediaKind).toBe('gigabit');
    expect(sw.interfaces.find((i: { label: string }) => i.label === '26')?.mediaKind).toBe('gigabit');
    expect(sw.interfaces.find((i: { label: string }) => i.label === '27')?.mediaKind).toBe('sfp');
    expect(sw.interfaces.find((i: { label: string }) => i.label === '28')?.mediaKind).toBe('sfp');

    const rtRes = await bundle.app.inject({ method: 'GET', url: '/api/devices/router/overview' });
    expect(rtRes.statusCode).toBe(200);
    expect(rtRes.json().data.model).toBe('CISCO1921/K9');
  });

  it('supports adding/updating/deleting devices dynamically', async () => {
    const createRes = await bundle.app.inject({
      method: 'POST',
      url: '/api/devices',
      headers: mutatingHeaders(),
      payload: {
        name: 'Switch Salle 2',
        type: 'ios_switch',
        chassisLayout: 'switch_24_2g_2sfp',
        method: 'telnet',
        host: '192.168.1.3',
        port: 23,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const newId = createRes.json().data.id as string;

    const patchRes = await bundle.app.inject({
      method: 'PATCH',
      url: `/api/devices/${newId}`,
      headers: mutatingHeaders(),
      payload: { name: 'Switch Salle 2 Rename' },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().data.name).toBe('Switch Salle 2 Rename');

    const delRes = await bundle.app.inject({
      method: 'DELETE',
      url: `/api/devices/${newId}`,
      headers: mutatingHeaders(),
    });
    expect(delRes.statusCode).toBe(200);
  });

  it('previews and executes quick actions, guards dangerous terminal commands, and logs to journal', async () => {
    const prevRes = await bundle.app.inject({
      method: 'POST',
      url: '/api/devices/switch/action',
      headers: mutatingHeaders(),
      payload: { action: 'vlan_create', params: { vlan: 30, name: 'Invites' }, preview: true },
    });
    expect(prevRes.statusCode).toBe(200);
    expect(prevRes.json().data.commands).toEqual(['vlan 30 name Invites']);

    const execRes = await bundle.app.inject({
      method: 'POST',
      url: '/api/devices/switch/action',
      headers: mutatingHeaders(),
      payload: { action: 'vlan_create', params: { vlan: 30, name: 'Invites' }, preview: false },
    });
    expect(execRes.statusCode).toBe(200);
    expect(execRes.json().data.errors).toEqual([]);

    const dangerRes = await bundle.app.inject({
      method: 'POST',
      url: '/api/devices/router/command',
      headers: mutatingHeaders(),
      payload: { command: 'erase startup-config', confirmed: false },
    });
    expect(dangerRes.statusCode).toBe(200);
    expect(dangerRes.json().needsConfirm).toBe(true);

    const journalRes = await bundle.app.inject({ method: 'GET', url: '/api/journal?page=1&pageSize=10' });
    expect(journalRes.statusCode).toBe(200);
    expect(journalRes.json().data.total).toBeGreaterThanOrEqual(1);
  });

  it('creates backups, computes line diffs, previews restore, and restores configuration in 1 click', async () => {
    // 1. Create initial backup (hostname = Routeur-1921)
    const b1Res = await bundle.app.inject({
      method: 'POST',
      url: '/api/devices/router/backup',
      headers: mutatingHeaders(),
      payload: {},
    });
    expect(b1Res.statusCode).toBe(201);
    const b1Id = b1Res.json().data.id as number;

    // 2. Rename router to Routeur-Modifie
    const renameRes = await bundle.app.inject({
      method: 'POST',
      url: '/api/devices/router/action',
      headers: mutatingHeaders(),
      payload: { action: 'basic', params: { hostname: 'Routeur-Modifie' }, preview: false },
    });
    expect(renameRes.statusCode).toBe(200);

    // 3. Diff backup #1 against live running-config
    const diffRes = await bundle.app.inject({
      method: 'GET',
      url: `/api/backups/diff?leftId=${b1Id}&againstRunning=true`,
    });
    expect(diffRes.statusCode).toBe(200);
    const diffData = diffRes.json().data;
    expect(diffData.diff.stats.added).toBeGreaterThan(0);
    expect(diffData.diff.stats.removed).toBeGreaterThan(0);

    // 4. Preview 1-click restore of backup #1
    const previewRes = await bundle.app.inject({
      method: 'POST',
      url: `/api/backups/${b1Id}/restore`,
      headers: mutatingHeaders(),
      payload: { preview: true, confirmed: false, backupBeforeRestore: true },
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json().data.commands).toContain('hostname Routeur-1921');

    // 5. Execute 1-click restore with automatic safety backup
    const restoreRes = await bundle.app.inject({
      method: 'POST',
      url: `/api/backups/${b1Id}/restore`,
      headers: mutatingHeaders(),
      payload: { preview: false, confirmed: true, backupBeforeRestore: true },
    });
    expect(restoreRes.statusCode).toBe(200);
    expect(restoreRes.json().data.errors).toEqual([]);
    expect(restoreRes.json().data.safetyBackup).toBeTruthy();

    // 6. Verify hostname is back to Routeur-1921
    const ovAfter = await bundle.app.inject({ method: 'GET', url: '/api/devices/router/overview' });
    expect(ovAfter.json().data.hostname).toBe('Routeur-1921');
  });

  it('runs a full diagnostic across the fleet', async () => {
    const diagRes = await bundle.app.inject({
      method: 'POST',
      url: '/api/diagnostic',
      headers: mutatingHeaders(),
      payload: {},
    });
    expect(diagRes.statusCode).toBe(200);
    const report = diagRes.json().data;
    expect(report.overallStatus).toBe('ok');
    expect(report.steps.length).toBeGreaterThanOrEqual(6);
  });

  it('builds the network topology tree and persists custom endpoint aliases', async () => {
    const topoRes = await bundle.app.inject({ method: 'GET', url: '/api/topology' });
    expect(topoRes.statusCode).toBe(200);
    const topo = topoRes.json().data;
    expect(topo.nodes).toHaveLength(2);
    expect(topo.summary.connectedEndpoints).toBeGreaterThanOrEqual(5);

    const swNode = topo.nodes.find((n: { deviceId: string }) => n.deviceId === 'switch');
    expect(swNode.uplinkDeviceId).toBe('router');
    const port1 = swNode.ports.find((p: { label: string }) => p.label === '1');
    expect(port1.endpoints[0]).toMatchObject({
      mac: '4c:72:b9:11:22:33',
      ip: '192.168.1.10',
      displayName: 'axed-pc',
    });

    // Reject unsafe non-http(s) panelUrl
    const badUrlRes = await bundle.app.inject({
      method: 'PUT',
      url: '/api/topology/aliases',
      headers: mutatingHeaders(),
      payload: {
        mac: '4c:72:b9:11:22:33',
        label: 'XSS',
        icon: 'pc',
        notes: '',
        panelUrl: 'javascript:alert(1)',
      },
    });
    expect(badUrlRes.statusCode).toBe(400);

    // Customize endpoint name, icon, notes & panelUrl
    const aliasRes = await bundle.app.inject({
      method: 'PUT',
      url: '/api/topology/aliases',
      headers: mutatingHeaders(),
      payload: {
        mac: '4c:72:b9:11:22:33',
        label: 'PC Principal',
        icon: 'laptop',
        notes: 'Bureau',
        panelUrl: 'https://192.168.1.10:8006',
      },
    });
    expect(aliasRes.statusCode).toBe(200);

    const topoAfter = (await bundle.app.inject({ method: 'GET', url: '/api/topology' })).json().data;
    const swAfter = topoAfter.nodes.find((n: { deviceId: string }) => n.deviceId === 'switch');
    const port1After = swAfter.ports.find((p: { label: string }) => p.label === '1');
    expect(port1After.endpoints[0]).toMatchObject({
      displayName: 'PC Principal',
      icon: 'laptop',
      notes: 'Bureau',
      panelUrl: 'https://192.168.1.10:8006',
    });

    // Reset alias
    const delRes = await bundle.app.inject({
      method: 'DELETE',
      url: `/api/topology/aliases/${encodeURIComponent('4c:72:b9:11:22:33')}`,
      headers: mutatingHeaders(),
    });
    expect(delRes.statusCode).toBe(200);
  });

  it('supports PoE summary, router DHCP leases & release, Wake-on-LAN, IPAM plan, and 24/7 monitoring', async () => {
    // 1. Switch PoE summary on a Cisco SMB PoE+ switch (SG350-28MP)
    const smbCreate = await bundle.app.inject({
      method: 'POST',
      url: '/api/devices',
      headers: mutatingHeaders(),
      payload: {
        name: 'Switch SG350 PoE',
        type: 'cisco_smb',
        chassisLayout: 'switch_24_2g_2sfp',
        method: 'ssh',
        host: '192.168.99.2',
        port: 22,
      },
    });
    expect(smbCreate.statusCode).toBe(201);
    const smbId = smbCreate.json().data.id as string;

    const poeRes = await bundle.app.inject({ method: 'GET', url: `/api/devices/${smbId}/poe` });
    expect(poeRes.statusCode).toBe(200);
    const poe = poeRes.json().data;
    expect(poe.supported).toBe(true);
    expect(poe.totalWatts).toBeGreaterThan(0);
    expect(poe.ports.length).toBeGreaterThan(0);

    // 2. Router DHCP leases & pools + 1-click release
    const dhcpRes = await bundle.app.inject({ method: 'GET', url: '/api/devices/router/dhcp' });
    expect(dhcpRes.statusCode).toBe(200);
    const dhcp = dhcpRes.json().data;
    expect(dhcp.pools.length).toBeGreaterThanOrEqual(1);
    expect(dhcp.leases.length).toBeGreaterThanOrEqual(1);

    const releaseRes = await bundle.app.inject({
      method: 'DELETE',
      url: `/api/devices/router/dhcp/bindings/${encodeURIComponent(dhcp.leases[0].ip)}`,
      headers: mutatingHeaders(),
    });
    expect(releaseRes.statusCode).toBe(200);

    // 3. Wake-on-LAN (demo mode)
    const wolRes = await bundle.app.inject({
      method: 'POST',
      url: '/api/wol',
      headers: mutatingHeaders(),
      payload: { mac: '4c:72:b9:11:22:33', ip: '192.168.1.10' },
    });
    expect(wolRes.statusCode).toBe(200);
    expect(wolRes.json().data.demoMode).toBe(true);
    expect(wolRes.json().data.mac).toBe('4c:72:b9:11:22:33');

    // 4. IPAM automatic plan
    const ipamRes = await bundle.app.inject({ method: 'GET', url: '/api/ipam' });
    expect(ipamRes.statusCode).toBe(200);
    const ipam = ipamRes.json().data;
    expect(ipam.subnets.length).toBeGreaterThanOrEqual(1);
    expect(ipam.subnets[0].entries.length).toBeGreaterThanOrEqual(2);
    expect(ipam.subnets[0].nextSuggestedStaticIp).toBeTruthy();

    // 5. 24/7 Monitoring dashboard, config, custom target, and check-now
    const monInit = await bundle.app.inject({ method: 'GET', url: '/api/monitor' });
    expect(monInit.statusCode).toBe(200);
    expect(monInit.json().data.targets.length).toBeGreaterThanOrEqual(1);

    const monCfg = await bundle.app.inject({
      method: 'PATCH',
      url: '/api/monitor/config',
      headers: mutatingHeaders(),
      payload: { enabled: true, intervalSeconds: 45 },
    });
    expect(monCfg.statusCode).toBe(200);
    expect(monCfg.json().data.enabled).toBe(true);
    expect(monCfg.json().data.intervalSeconds).toBe(45);

    const addTarget = await bundle.app.inject({
      method: 'POST',
      url: '/api/monitor/targets',
      headers: mutatingHeaders(),
      payload: { name: 'Serveur Local', host: '127.0.0.1', kind: 'server', enabled: true },
    });
    expect(addTarget.statusCode).toBe(201);
    const targetId = addTarget.json().data.id as string;

    const checkNow = await bundle.app.inject({
      method: 'POST',
      url: '/api/monitor/check-now',
      headers: mutatingHeaders(),
      payload: {},
    });
    expect(checkNow.statusCode).toBe(200);
    const targetAfter = checkNow
      .json()
      .data.targets.find((t: { id: string }) => t.id === targetId);
    expect(targetAfter.status).toBe('up');
    expect(targetAfter.history.length).toBeGreaterThanOrEqual(1);

    const delTarget = await bundle.app.inject({
      method: 'DELETE',
      url: `/api/monitor/targets/${encodeURIComponent(targetId)}`,
      headers: mutatingHeaders(),
    });
    expect(delTarget.statusCode).toBe(200);
  });

  it('configures the Discord bot, enforces whitelist & guardrails, and executes slash commands with button confirmations', async () => {
    const initRes = await bundle.app.inject({ method: 'GET', url: '/api/discord-bot' });
    expect(initRes.statusCode).toBe(200);
    expect(initRes.json().data.commands).toHaveLength(17);

    // Reject invalid Discord snowflake IDs
    const badCfg = await bundle.app.inject({
      method: 'PATCH',
      url: '/api/discord-bot/config',
      headers: mutatingHeaders(),
      payload: { allowedUserIds: 'not-a-snowflake' },
    });
    expect(badCfg.statusCode).toBe(400);

    // Fail-closed before any user is whitelisted
    const blockedBefore = await bundle.discordBot.commands.executeSlashCommand({
      userId: '111222333444555666',
      username: 'axed',
      channelId: '555666777888999000',
      name: 'status',
      options: {},
    });
    expect(blockedBefore.ok).toBe(false);

    // Save valid whitelist & config
    const saveCfg = await bundle.app.inject({
      method: 'PATCH',
      url: '/api/discord-bot/config',
      headers: mutatingHeaders(),
      payload: {
        enabled: true,
        botToken: 'test-token-value',
        guildId: '999888777666555444',
        allowedUserIds: '111222333444555666',
        allowControlCommands: true,
      },
    });
    expect(saveCfg.statusCode).toBe(200);
    expect(saveCfg.json().data.config.hasBotToken).toBe(true);

    // Unauthorized user is still rejected
    const unauth = await bundle.discordBot.commands.executeSlashCommand({
      userId: '222333444555666777',
      username: 'intrus',
      channelId: '555666777888999000',
      name: 'list',
      options: {},
    });
    expect(unauth.ok).toBe(false);

    // Add a Cisco SMB PoE+ switch so PoE / port-profile commands run against it
    await bundle.app.inject({
      method: 'POST',
      url: '/api/devices',
      headers: mutatingHeaders(),
      payload: {
        name: 'SW1 SG350',
        type: 'cisco_smb',
        chassisLayout: 'switch_24_2g_2sfp',
        method: 'ssh',
        host: '192.168.1.2',
        port: 22,
      },
    });

    const authCtx = {
      userId: '111222333444555666',
      username: 'axed',
      channelId: '555666777888999000',
    };

    // Core read & manage commands
    expect((await bundle.discordBot.commands.executeSlashCommand({ ...authCtx, name: 'help', options: {} })).ok).toBe(true);
    expect((await bundle.discordBot.commands.executeSlashCommand({ ...authCtx, name: 'status', options: {} })).ok).toBe(true);
    expect((await bundle.discordBot.commands.executeSlashCommand({ ...authCtx, name: 'list', options: {} })).ok).toBe(true);
    expect((await bundle.discordBot.commands.executeSlashCommand({ ...authCtx, name: 'ping', options: { cible: '127.0.0.1' } })).ok).toBe(true);
    expect((await bundle.discordBot.commands.executeSlashCommand({ ...authCtx, name: 'ipam', options: {} })).ok).toBe(true);
    expect((await bundle.discordBot.commands.executeSlashCommand({ ...authCtx, name: 'alerts', options: {} })).ok).toBe(true);
    expect((await bundle.discordBot.commands.executeSlashCommand({ ...authCtx, name: 'wol', options: { machine: '4c:72:b9:11:22:33' } })).ok).toBe(true);
    expect((await bundle.discordBot.commands.executeSlashCommand({ ...authCtx, name: 'poe', options: {} })).ok).toBe(true);
    expect((await bundle.discordBot.commands.executeSlashCommand({ ...authCtx, name: 'dhcp', options: {} })).ok).toBe(true);
    expect((await bundle.discordBot.commands.executeSlashCommand({ ...authCtx, name: 'port', options: { numero: 1 } })).ok).toBe(true);
    expect((await bundle.discordBot.commands.executeSlashCommand({ ...authCtx, name: 'backup', options: { appareil: 'router' } })).ok).toBe(true);
    expect((await bundle.discordBot.commands.executeSlashCommand({ ...authCtx, name: 'diag', options: {} })).ok).toBe(true);

    // Control command requires button confirmation, then executes on Confirm
    const dhcpPrompt = await bundle.discordBot.commands.executeSlashCommand({
      ...authCtx,
      name: 'dhcp-release',
      options: { ip: '192.168.1.10' },
    });
    expect(dhcpPrompt.ok).toBe(true);
    const confirmBtn = dhcpPrompt.components?.[0]?.components?.[0];
    expect(confirmBtn?.custom_id.startsWith('confirm:')).toBe(true);

    const confirmed = await bundle.discordBot.commands.executeButtonAction({
      ...authCtx,
      customId: confirmBtn!.custom_id,
    });
    expect(confirmed.ok).toBe(true);
    expect(confirmed.embeds[0]?.title).toContain('libéré');

    // Port-profile returns confirmation buttons and Cancel aborts cleanly
    const profilePrompt = await bundle.discordBot.commands.executeSlashCommand({
      ...authCtx,
      name: 'port-profile',
      options: { port: 4, profil: 'serveur', nom: 'Imprimante-3D' },
    });
    expect(profilePrompt.ok).toBe(true);
    const cancelBtn = profilePrompt.components?.[0]?.components?.[1];
    expect(cancelBtn?.custom_id.startsWith('cancel:')).toBe(true);

    const cancelled = await bundle.discordBot.commands.executeButtonAction({
      ...authCtx,
      customId: cancelBtn!.custom_id,
    });
    expect(cancelled.ok).toBe(true);
    expect(cancelled.embeds[0]?.title).toContain('annulée');

    // Guardrail blocks turning off an uplink/trunk port (Port 25 in simulator)
    const blockedTrunk = await bundle.discordBot.commands.executeSlashCommand({
      ...authCtx,
      name: 'port-toggle',
      options: { port: 25, etat: 'off' },
    });
    expect(blockedTrunk.ok).toBe(false);
    expect(blockedTrunk.embeds[0]?.title).toContain('bloquée');
  });
});
