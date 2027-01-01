import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BACKGROUND_INTERFACE,
  flatpakCommand,
  PORTAL_BUS_NAME,
  PORTAL_PATH,
  REQUEST_INTERFACE,
  requestAutostart,
  requestPath,
} from './background-portal';
import {
  DBusConnection,
  type DBusMessage,
  type DBusValue,
  MESSAGE_TYPE,
  marshalBody,
  marshalMessage,
  messageLength,
  socketPathFromAddress,
  splitSignature,
  unmarshalMessage,
} from './dbus';

describe('D-Bus wire format', () => {
  it('splits signatures into complete types', () => {
    expect(splitSignature('sa{sv}u')).toEqual(['s', 'a{sv}', 'u']);
    expect(splitSignature('a(yv)aas(sb)')).toEqual(['a(yv)', 'aas', '(sb)']);
    expect(() => splitSignature('a{sv')).toThrow();
    expect(() => splitSignature('x')).toThrow(/Unsupported/);
  });

  it('pads strings and arrays as the spec says', () => {
    // 'ab' as a string: length 2, the bytes, NUL; then a u32 aligned to 4.
    expect([...marshalBody('su', ['ab', 7])]).toEqual([2, 0, 0, 0, 97, 98, 0, 0, 7, 0, 0, 0]);
    // An array of structs: the length (8) leaves out the 4 bytes of padding before the first struct.
    expect([...marshalBody('a(y)', [[[1], [2]]])]).toEqual([
      9, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 2,
    ]);
    // An empty array of 8-aligned elements still pads to where they would start.
    expect([...marshalBody('a{sv}', [[]])]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('reads back what it writes', () => {
    const body: DBusValue[] = [
      '',
      [
        ['handle_token', { signature: 's', value: 'zamu_1' }],
        ['autostart', { signature: 'b', value: true }],
        ['commandline', { signature: 'as', value: ['zamu-desktop', '--hidden'] }],
        ['nested', { signature: 'a{sv}', value: [['n', { signature: 'u', value: 3 }]] }],
      ],
    ];
    const bytes = marshalMessage({
      type: MESSAGE_TYPE.methodCall,
      serial: 9,
      destination: PORTAL_BUS_NAME,
      path: PORTAL_PATH,
      interface: BACKGROUND_INTERFACE,
      member: 'RequestBackground',
      signature: 'sa{sv}',
      body,
    });
    expect(messageLength(bytes)).toBe(bytes.length);
    expect(messageLength(bytes.subarray(0, 10))).toBeNull();
    const message = unmarshalMessage(bytes);
    expect(message).toMatchObject({
      type: MESSAGE_TYPE.methodCall,
      serial: 9,
      destination: PORTAL_BUS_NAME,
      path: PORTAL_PATH,
      interface: BACKGROUND_INTERFACE,
      member: 'RequestBackground',
      signature: 'sa{sv}',
    });
    expect(message.body).toEqual(body);
  });

  it('refuses values that do not fit the signature', () => {
    expect(() => marshalBody('u', ['1'])).toThrow(TypeError);
    expect(() => marshalBody('s', [])).toThrow(/1 values/);
    expect(() => marshalBody('v', [{ signature: 'ss', value: 'a' }])).toThrow(/one complete type/);
  });

  it('finds the unix socket in a bus address', () => {
    expect(socketPathFromAddress('unix:path=/run/user/1000/bus')).toBe('/run/user/1000/bus');
    expect(socketPathFromAddress('tcp:host=x;unix:path=/run/flatpak/bus,guid=abc')).toBe('/run/flatpak/bus');
    expect(socketPathFromAddress('unix:abstract=/tmp/dbus-1')).toBe('\0/tmp/dbus-1');
    expect(socketPathFromAddress('unix:path=/tmp/a%20b')).toBe('/tmp/a b');
    expect(socketPathFromAddress('')).toBeNull();
  });

  it("reads the Flatpak's command from its manifest", async () => {
    expect(await flatpakCommand(async () => '{"id":"io.reddevs.Zamu","command":"electron-wrapper"}')).toBe(
      'electron-wrapper',
    );
    expect(await flatpakCommand(async () => '{"command":"rm -rf /"}')).toBe('zamu-desktop');
    expect(
      await flatpakCommand(async () => {
        throw new Error('ENOENT');
      }),
    ).toBe('zamu-desktop');
  });

  it('names request objects as the portal does', () => {
    expect(requestPath(':1.42', 'zamu_1')).toBe('/org/freedesktop/portal/desktop/request/1_42/zamu_1');
  });
});

// Against a real bus: dbus-daemon checks every message it gets, so a framing or padding mistake makes it
// drop the connection. The portal is played by a second connection that owns its bus name.
//
// The bus gets its own config instead of `--session`, which also loads the machine's service files. With
// those, calling the portal's name while nobody owns it starts the desktop's real portal on this bus. That
// portal could write an autostart entry. Its backend also outlives the daemon and holds the test worker's
// stderr open, so Vitest never exits.
const busConfig = (socketPath: string) => `<!DOCTYPE busconfig PUBLIC
 "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:path=${socketPath}</listen>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow send_destination="*" eavesdrop="true"/>
    <allow eavesdrop="true"/>
    <allow own="*"/>
  </policy>
</busconfig>
`;
const hasDaemon = (() => {
  try {
    execFileSync('dbus-daemon', ['--version'], { stdio: 'ignore' });
    return process.platform === 'linux' && typeof process.getuid === 'function';
  } catch {
    return false;
  }
})();

describe.skipIf(!hasDaemon)('on a real session bus', () => {
  let daemon: ChildProcess;
  let folder: string;
  let address: string;
  const uid = process.getuid?.() ?? 0;

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'zamu-dbus-'));
    const config = join(folder, 'bus.conf');
    writeFileSync(config, busConfig(join(folder, 'bus')));
    daemon = spawn(
      'dbus-daemon',
      [`--config-file=${config}`, '--nofork', '--nopidfile', '--print-address=1'],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    address = await new Promise<string>((resolve, reject) => {
      daemon.stdout?.once('data', (chunk: Buffer) => resolve(chunk.toString().trim()));
      daemon.once('error', reject);
    });
  });

  afterAll(() => {
    daemon?.kill();
    rmSync(folder, { recursive: true, force: true });
  });

  const socket = () => socketPathFromAddress(address) ?? '';

  it('says Hello and calls the bus', async () => {
    const connection = await DBusConnection.open(socket(), uid);
    expect(connection.uniqueName).toMatch(/^:1\.\d+$/);
    const names = await connection.call({
      destination: 'org.freedesktop.DBus',
      path: '/org/freedesktop/DBus',
      interface: 'org.freedesktop.DBus',
      member: 'ListNames',
    });
    expect(names.body[0]).toContain(connection.uniqueName);
    await expect(
      connection.call({
        destination: 'org.example.Missing',
        path: '/',
        interface: 'org.example.Missing',
        member: 'Nothing',
      }),
    ).rejects.toMatchObject({ name: 'org.freedesktop.DBus.Error.ServiceUnknown' });
    connection.close();
  });

  it("can't start the machine's own services", async () => {
    const connection = await DBusConnection.open(socket(), uid);
    const names = await connection.call({
      destination: 'org.freedesktop.DBus',
      path: '/org/freedesktop/DBus',
      interface: 'org.freedesktop.DBus',
      member: 'ListActivatableNames',
    });
    expect(names.body[0]).toEqual(['org.freedesktop.DBus']);
    connection.close();
  });

  /** Owns the portal's name and answers RequestBackground with `code` and `results`. */
  async function fakePortal(
    code: number,
    results: (enabled: boolean) => [string, { signature: string; value: DBusValue }][],
  ) {
    const portal = await DBusConnection.open(socket(), uid);
    const received: DBusMessage[] = [];
    portal.onMessage((message) => {
      if (message.type !== MESSAGE_TYPE.methodCall || message.member !== 'RequestBackground') return;
      received.push(message);
      const options = message.body[1] as [string, { value: DBusValue }][];
      const token = options.find(([key]) => key === 'handle_token')?.[1].value as string;
      const enabled = options.find(([key]) => key === 'autostart')?.[1].value === true;
      const path = requestPath(message.sender ?? '', token);
      portal.send({
        type: MESSAGE_TYPE.methodReturn,
        replySerial: message.serial,
        destination: message.sender ?? '',
        signature: 'o',
        body: [path],
      });
      portal.send({
        type: MESSAGE_TYPE.signal,
        destination: message.sender ?? '',
        path,
        interface: REQUEST_INTERFACE,
        member: 'Response',
        signature: 'ua{sv}',
        body: [code, results(enabled)],
      });
    });
    await portal.call({
      destination: 'org.freedesktop.DBus',
      path: '/org/freedesktop/DBus',
      interface: 'org.freedesktop.DBus',
      member: 'RequestName',
      signature: 'su',
      body: [PORTAL_BUS_NAME, 4],
    });
    return { portal, received };
  }

  it('asks the Background portal for autostart and reads its answer', async () => {
    const { portal, received } = await fakePortal(0, (enabled) => [
      ['background', { signature: 'b', value: true }],
      ['autostart', { signature: 'b', value: enabled }],
    ]);
    const env = { DBUS_SESSION_BUS_ADDRESS: address };
    expect(await requestAutostart({ enabled: true, env, uid, command: 'zamu-desktop' })).toBe('granted');
    expect(await requestAutostart({ enabled: false, env, uid, command: 'zamu-desktop' })).toBe('granted');
    const [first] = received;
    if (!first) throw new Error('The fake portal got no call.');
    const options = Object.fromEntries(
      (first.body[1] as [string, { value: DBusValue }][]).map(([key, value]) => [key, value.value]),
    );
    expect(first.body[0]).toBe('');
    expect(options).toMatchObject({
      autostart: true,
      commandline: ['zamu-desktop', '--hidden'],
      'dbus-activatable': false,
    });
    expect(String(options.handle_token)).toMatch(/^zamu_[0-9a-f]{16}$/);
    portal.close();
  });

  it('reports a refusal', async () => {
    const { portal } = await fakePortal(1, () => []);
    expect(
      await requestAutostart({
        enabled: true,
        env: { DBUS_SESSION_BUS_ADDRESS: address },
        uid,
        command: 'zamu-desktop',
      }),
    ).toBe('refused');
    portal.close();
  });

  it('reports a desktop that allowed the request but kept autostart off', async () => {
    const { portal } = await fakePortal(0, () => [['autostart', { signature: 'b', value: false }]]);
    expect(
      await requestAutostart({
        enabled: true,
        env: { DBUS_SESSION_BUS_ADDRESS: address },
        uid,
        command: 'zamu-desktop',
      }),
    ).toBe('refused');
    portal.close();
  });

  it('gives up without a portal or a bus', async () => {
    // The fake portals above have closed, so nobody owns the name now.
    expect(
      await requestAutostart({
        enabled: true,
        env: { DBUS_SESSION_BUS_ADDRESS: address },
        uid,
        command: 'zamu-desktop',
      }),
    ).toBe('failed');
    expect(await requestAutostart({ enabled: true, env: {}, uid, command: 'zamu-desktop' })).toBe('failed');
    expect(
      await requestAutostart({
        enabled: true,
        env: { DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(folder, 'none')}` },
        uid,
        command: 'zamu-desktop',
      }),
    ).toBe('failed');
  });
});
