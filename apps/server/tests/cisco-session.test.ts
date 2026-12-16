import { describe, expect, it } from 'vitest';
import type { DeviceTransport } from '../src/domain/ports.js';
import {
  CiscoSession,
  extractLastLine,
  hasCiscoPrompt,
  stripTrailingSyslog,
} from '../src/infrastructure/cisco/cisco-session.js';

class MockTransport implements DeviceTransport {
  readonly kind = 'sim' as const;
  readonly newline = '\r';
  private readonly queue: string[] = [];
  readonly sent: string[] = [];
  private readonly onSend: (text: string, push: (chunk: string) => void) => void;

  constructor(onSend: (text: string, push: (chunk: string) => void) => void) {
    this.onSend = onSend;
  }

  async send(text: string): Promise<void> {
    this.sent.push(text);
    this.onSend(text, (chunk) => {
      this.queue.push(chunk);
    });
  }

  async read(timeoutMs = 20): Promise<string> {
    if (this.queue.length > 0) {
      return this.queue.shift()!;
    }
    await new Promise((r) => setTimeout(r, Math.min(timeoutMs, 10)));
    return this.queue.shift() ?? '';
  }

  async close(): Promise<void> {
    // noop
  }
}

describe('CiscoSession prompt, syslog, and pagination handling', () => {
  it('recognizes prompt followed by Cisco SMB letter-severity syslog on new line(s)', () => {
    const buf =
      'no shutdown\nSW1(config-if)#\n16-Dec-2026 21:38:22 %LINK-I-Up:  gi23\n16-Dec-2026 21:38:23 %STP-W-PORTSTATUS: gi23: STP status Forwarding\n';
    expect(hasCiscoPrompt(buf)).toBe(true);
    expect(extractLastLine(buf)).toBe('SW1(config-if)#');
    expect(CiscoSession.stripOutput(buf, 'no shutdown')).toBe('');
  });

  it('recognizes prompt followed inline by Cisco SMB syslog (after CR removal)', () => {
    const buf = 'no shutdown\nSW1(config-if)#16-Dec-2026 21:38:22 %LINK-I-Up:  gi23\n';
    expect(hasCiscoPrompt(buf)).toBe(true);
    expect(extractLastLine(buf)).toBe('SW1(config-if)#');
    expect(CiscoSession.stripOutput(buf, 'no shutdown')).toBe('');
  });

  it('recognizes prompt followed by inline syslog and additional syslog lines', () => {
    const buf =
      'shutdown\nSW1(config-if)# 16-Dec-2026 21:38:22 %LINK-W-Down:  gi23\n16-Dec-2026 21:38:22 %STP-W-PORTSTATUS: gi23: STP status Disabled\n';
    expect(hasCiscoPrompt(buf)).toBe(true);
    expect(extractLastLine(buf)).toBe('SW1(config-if)#');
  });

  it('recognizes prompt followed by Cisco IOS numeric-severity syslog', () => {
    const buf =
      'no shutdown\nRouter(config-if)#\n*Mar  1 00:05:12.123: %LINK-3-UPDOWN: Interface GigabitEthernet0/1, changed state to up\n';
    expect(hasCiscoPrompt(buf)).toBe(true);
    expect(extractLastLine(buf)).toBe('Router(config-if)#');
  });

  it('does not strip CLI error lines as syslog', () => {
    const buf = "interface gi99\n% Invalid input detected at '^' marker.\nSW1(config)#";
    expect(stripTrailingSyslog(buf)).toBe(buf);
    expect(hasCiscoPrompt(buf)).toBe(true);
    expect(CiscoSession.stripOutput(buf, 'interface gi99')).toContain('Invalid input');
  });

  it('completes configure() when Cisco SMB emits %LINK-I-Up after no shutdown', async () => {
    const transport = new MockTransport((text, push) => {
      const cmd = text.trim();
      if (!cmd) {
        push('SW1#');
      } else if (cmd === 'configure terminal') {
        push('configure terminal\r\nSW1(config)#');
      } else if (cmd === 'interface gi23') {
        push('interface gi23\r\nSW1(config-if)#');
      } else if (cmd === 'no shutdown') {
        push('no shutdown\r\nSW1(config-if)#\r16-Dec-2026 21:38:22 %LINK-I-Up:  gi23\r\n');
      } else if (cmd === 'exit') {
        push('exit\r\nSW1(config)#');
      } else if (cmd === 'end') {
        push('end\r\nSW1#');
      }
    });

    const session = new CiscoSession(transport, {
      username: 'cisco',
      password: 'pwd',
      enablePassword: '',
    });

    const res = await session.configure([
      { command: 'interface gi23' },
      { command: 'no shutdown' },
      { command: 'exit' },
    ]);

    expect(res.errors).toEqual([]);
    expect(session.prompt).toBe('SW1#');
  });

  it('recovers via Enter nudge when syslog swallows the prompt completely', async () => {
    let inInterface = false;
    const transport = new MockTransport((text, push) => {
      const cmd = text.trim();
      if (!cmd) {
        push(inInterface ? 'SW1(config-if)#' : 'SW1#');
      } else if (cmd === 'configure terminal') {
        push('configure terminal\r\nSW1(config)#');
      } else if (cmd === 'interface gi23') {
        inInterface = true;
        push('interface gi23\r\nSW1(config-if)#');
      } else if (cmd === 'no shutdown') {
        // Syslog arrives with NO prompt printed until Enter is pressed
        push('no shutdown\r\n16-Dec-2026 21:38:22 %LINK-I-Up:  gi23\r\n');
      } else if (cmd === 'exit') {
        inInterface = false;
        push('exit\r\nSW1(config)#');
      } else if (cmd === 'end') {
        push('end\r\nSW1#');
      }
    });

    const session = new CiscoSession(transport, {
      username: 'cisco',
      password: 'pwd',
      enablePassword: '',
    });

    const res = await session.configure([
      { command: 'interface gi23' },
      { command: 'no shutdown' },
      { command: 'exit' },
    ]);

    expect(res.errors).toEqual([]);
    expect(session.prompt).toBe('SW1#');
  });

  it('handles 53-char Cisco SMB More pagination prompt split across chunks', async () => {
    const transport = new MockTransport((text, push) => {
      if (text === ' ') {
        push('\r\ngi23     1G-Copper    Full    1000  Enabled  Off  Up          Disabled Off\r\nSW1#');
      } else if (text.trim() === 'show interfaces status') {
        push('show interfaces status\r\ngi1      1G-Copper    Full    1000  Enabled  Off  Up          Disabled Off\r\n');
        push('More: <space>,  Quit: q or CTRL+Z, ');
        push('One line: <return>');
      }
    });

    const session = new CiscoSession(transport, {
      username: 'cisco',
      password: 'pwd',
      enablePassword: '',
    });

    const out = await session.run('show interfaces status', 5000);
    expect(out).toContain('gi1');
    expect(out).toContain('gi23');
    expect(out).not.toContain('More:');
    expect(transport.sent).toContain(' ');
  });
});
