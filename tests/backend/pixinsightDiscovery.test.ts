import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import dgram from 'dgram';
import { spawn, spawnSync } from 'child_process';
import type { AddressInfo } from 'net';

/**
 * Find in the PixInsight connector's Settings: PJSR has no UDP socket, so the connector runs a small
 * program (PowerShell, Perl or Python 3) that sends the LAN discovery ping and prints the answers.
 * These tests run the real Perl and Python programs against a responder shaped like server/index.ts's.
 */

const SCRIPT = fs.readFileSync(path.join(process.cwd(), 'server', 'assets', 'pixinsight', 'NebulisConnector.js'), 'utf8');

function loadScript() {
  const code = SCRIPT.replace(/^#.*$/gm, '// pjsr directive');
  const mod: { exports: any } = { exports: {} }; // eslint-disable-line @typescript-eslint/no-explicit-any
  new Function('module', 'exports', code)(mod, mod.exports);
  return mod.exports;
}

const has = (program: string) => spawnSync(program, ['--version'], { stdio: 'ignore' }).status === 0;

let responder: dgram.Socket;
let port: number;

beforeAll(async () => {
  responder = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  responder.on('message', (msg, rinfo) => {
    let req: { service?: string } | null = null;
    try { req = JSON.parse(msg.toString()); } catch { return; }
    if (req?.service !== 'nebulis') return;
    const reply = { service: 'nebulis', port: 3002, url: null, instanceId: 'inst-1', hostname: 'observatory', version: '1.0.0' };
    responder.send(Buffer.from(JSON.stringify(reply)), rinfo.port, rinfo.address);
  });
  await new Promise<void>(resolve => responder.bind(0, '127.0.0.1', resolve));
  port = (responder.address() as AddressInfo).port;
});

afterAll(() => responder.close());

/** Runs a discovery program with the port swapped for the test responder's; resolves with what it printed. */
function run(command: { program: string; args: string[] }): Promise<string> {
  const args = command.args.map(a => a.replaceAll('47890', String(port)));
  return new Promise((resolve, reject) => {
    const child = spawn(command.program, args);
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.on('error', reject);
    child.on('close', () => resolve(out));
  });
}

describe('LAN discovery from the PixInsight connector', () => {
  it('asks Perl first, then Python 3, outside Windows; PowerShell on Windows, as an encoded command', () => {
    const m = loadScript();
    expect(m.discoveryCommands('Linux').map((c: { program: string }) => c.program)).toEqual(['perl', 'python3']);
    expect(m.discoveryCommands('MacOSX').map((c: { program: string }) => c.program)).toEqual(['perl', 'python3']);
    const [win] = m.discoveryCommands('MSWindows');
    expect(win.program).toBe('powershell');
    expect(win.args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-EncodedCommand']);
    const script = Buffer.from(win.args[3], 'base64').toString('utf16le');
    expect(script).toContain("'{\"service\":\"nebulis\"}'");
    expect(script).toContain(',47890)');
    expect(m.powershellEncoded("$a='é'")).toBe(Buffer.from("$a='é'", 'utf16le').toString('base64'));
  });

  it('lists each server once, at the address it answered from, by its LAN address when it also answered locally', () => {
    const m = loadScript();
    const reply = (id: string, extra = {}) => JSON.stringify({ service: 'nebulis', port: 3002, url: null, instanceId: id, version: '1.0.0', ...extra });
    const out = [
      `127.0.0.1\t${reply('a', { hostname: 'observatory' })}`,
      `192.168.1.20\t${reply('a', { hostname: 'observatory' })}`,
      `192.168.1.30\t${reply('b')}`,
      `192.168.1.40\t{"service":"other","port":1}`,
      'garbage',
      `192.168.1.50\t${JSON.stringify({ service: 'nebulis', port: 'x' })}`,
    ].join('\n');
    expect(m.parseDiscoveryReplies(out)).toEqual([
      { name: 'observatory', url: 'http://192.168.1.20:3002', version: '1.0.0' },
      { name: '192.168.1.30', url: 'http://192.168.1.30:3002', version: '1.0.0' },
    ]);
    expect(m.parseDiscoveryReplies('')).toEqual([]);
  });

  for (const program of ['perl', 'python3']) {
    it.skipIf(!has(program))(`finds a server with the real ${program} program`, async () => {
      const m = loadScript();
      const command = m.discoveryCommands('Linux').find((c: { program: string }) => c.program === program);
      const servers = m.parseDiscoveryReplies(await run(command));
      expect(servers).toEqual([{ name: 'observatory', url: 'http://127.0.0.1:3002', version: '1.0.0' }]);
    }, 10_000);
  }
});
