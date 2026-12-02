// A small client for the D-Bus session bus, enough for the XDG desktop portals inside Flatpak: connect over
// a unix socket, authenticate with EXTERNAL, call methods, receive signals. Electron has no D-Bus API, and
// the npm clients are either unmaintained or new and unknown, so the app speaks the wire format itself
// (https://dbus.freedesktop.org/doc/dbus-specification.html, "Message Protocol"). It marshals the types the
// portals use: y b u i s o g v, arrays, dicts and structs. 64-bit integers, doubles and file descriptors
// are left out.

import { connect, type Socket } from 'node:net';

/** A value in a message body. `v` is `{ signature, value }`; a dict is an array of `[key, value]` pairs. */
export type DBusValue = string | number | boolean | DBusVariant | DBusValue[] | [DBusValue, DBusValue][];
export interface DBusVariant {
  signature: string;
  value: DBusValue;
}

export const MESSAGE_TYPE = { methodCall: 1, methodReturn: 2, error: 3, signal: 4 } as const;
const FLAG_NO_REPLY_EXPECTED = 0x1;
const HEADER = {
  path: 1,
  interface: 2,
  member: 3,
  errorName: 4,
  replySerial: 5,
  destination: 6,
  sender: 7,
  signature: 8,
} as const;

export interface DBusMessage {
  type: number;
  flags: number;
  serial: number;
  path?: string;
  interface?: string;
  member?: string;
  errorName?: string;
  replySerial?: number;
  destination?: string;
  sender?: string;
  signature: string;
  body: DBusValue[];
}

// --- Signatures --------------------------------------------------------------------------------------

/** Splits a signature into its complete types: 'sa{sv}u' -> ['s', 'a{sv}', 'u']. */
export function splitSignature(signature: string): string[] {
  const types: string[] = [];
  let index = 0;
  while (index < signature.length) {
    const end = completeTypeEnd(signature, index);
    types.push(signature.slice(index, end));
    index = end;
  }
  return types;
}

function completeTypeEnd(signature: string, start: number): number {
  const code = signature[start];
  if (code === undefined) throw new Error(`Incomplete D-Bus signature '${signature}'.`);
  if (code === 'a') return completeTypeEnd(signature, start + 1);
  if (code === '(' || code === '{') {
    const close = code === '(' ? ')' : '}';
    let index = start + 1;
    while (signature[index] !== close) {
      if (index >= signature.length) throw new Error(`Unclosed '${code}' in D-Bus signature '${signature}'.`);
      index = completeTypeEnd(signature, index);
    }
    return index + 1;
  }
  if ('ybuisogv'.includes(code)) return start + 1;
  throw new Error(`Unsupported D-Bus type '${code}' in '${signature}'.`);
}

function alignmentOf(type: string): number {
  switch (type[0]) {
    case 'y':
    case 'g':
    case 'v':
      return 1;
    case '(':
    case '{':
      return 8;
    default:
      return 4;
  }
}

// --- Writing -----------------------------------------------------------------------------------------

class Writer {
  private chunks: Buffer[] = [];
  length = 0;

  constructor(private readonly base = 0) {}

  private push(buffer: Buffer): void {
    this.chunks.push(buffer);
    this.length += buffer.length;
  }

  align(alignment: number): void {
    const padding = (alignment - ((this.base + this.length) % alignment)) % alignment;
    if (padding) this.push(Buffer.alloc(padding));
  }

  byte(value: number): void {
    this.push(Buffer.from([value & 0xff]));
  }

  uint32(value: number): void {
    this.align(4);
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32LE(value >>> 0);
    this.push(buffer);
  }

  int32(value: number): void {
    this.align(4);
    const buffer = Buffer.alloc(4);
    buffer.writeInt32LE(value);
    this.push(buffer);
  }

  string(value: string): void {
    const bytes = Buffer.from(value, 'utf8');
    this.uint32(bytes.length);
    this.push(bytes);
    this.byte(0);
  }

  signature(value: string): void {
    const bytes = Buffer.from(value, 'ascii');
    if (bytes.length > 255) throw new Error('D-Bus signature too long.');
    this.byte(bytes.length);
    this.push(bytes);
    this.byte(0);
  }

  /** Splices in a buffer written by another Writer whose base matched this position. */
  raw(buffer: Buffer): void {
    this.push(buffer);
  }

  value(type: string, value: DBusValue): void {
    switch (type[0]) {
      case 'y':
        this.byte(expectNumber(type, value));
        return;
      case 'b':
        if (typeof value !== 'boolean') throw new TypeError(`Expected a boolean for D-Bus type 'b'.`);
        this.uint32(value ? 1 : 0);
        return;
      case 'u':
        this.uint32(expectNumber(type, value));
        return;
      case 'i':
        this.int32(expectNumber(type, value));
        return;
      case 's':
      case 'o':
        this.string(expectString(type, value));
        return;
      case 'g':
        this.signature(expectString(type, value));
        return;
      case 'v': {
        const variant = value as DBusVariant;
        if (typeof variant !== 'object' || variant === null || typeof variant.signature !== 'string') {
          throw new TypeError(`Expected { signature, value } for D-Bus type 'v'.`);
        }
        if (splitSignature(variant.signature).length !== 1) {
          throw new Error(`A variant holds one complete type, not '${variant.signature}'.`);
        }
        this.signature(variant.signature);
        this.value(variant.signature, variant.value);
        return;
      }
      case 'a': {
        if (!Array.isArray(value)) throw new TypeError(`Expected an array for D-Bus type '${type}'.`);
        const element = type.slice(1);
        this.align(4);
        // The length excludes the padding before the first element, so the elements are written at their
        // real position and measured afterwards.
        const elementsStart = this.base + this.length + 4;
        const padding =
          (alignmentOf(element) - (elementsStart % alignmentOf(element))) % alignmentOf(element);
        const elements = new Writer(elementsStart + padding);
        for (const item of value) elements.value(element, item as DBusValue);
        if (elements.length > 67108864) throw new Error('D-Bus array too long.');
        this.uint32(elements.length);
        if (padding) this.raw(Buffer.alloc(padding));
        this.raw(elements.toBuffer());
        return;
      }
      case '(':
      case '{': {
        if (!Array.isArray(value)) throw new TypeError(`Expected an array for D-Bus type '${type}'.`);
        const members = splitSignature(type.slice(1, -1));
        if (members.length !== value.length) {
          throw new Error(`D-Bus type '${type}' has ${members.length} members, got ${value.length}.`);
        }
        this.align(8);
        for (const [index, member] of members.entries()) this.value(member, value[index] as DBusValue);
        return;
      }
      default:
        throw new Error(`Unsupported D-Bus type '${type}'.`);
    }
  }

  toBuffer(): Buffer {
    return Buffer.concat(this.chunks, this.length);
  }
}

function expectNumber(type: string, value: DBusValue): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new TypeError(`Expected an integer for D-Bus type '${type}'.`);
  }
  return value;
}

function expectString(type: string, value: DBusValue): string {
  if (typeof value !== 'string') throw new TypeError(`Expected a string for D-Bus type '${type}'.`);
  return value;
}

/** Writes a body with the given signature, starting at an 8-aligned offset as message bodies do. */
export function marshalBody(signature: string, body: readonly DBusValue[]): Buffer {
  const types = splitSignature(signature);
  if (types.length !== body.length) {
    throw new Error(`Signature '${signature}' has ${types.length} values, got ${body.length}.`);
  }
  const writer = new Writer();
  for (const [index, type] of types.entries()) writer.value(type, body[index] as DBusValue);
  return writer.toBuffer();
}

export interface OutgoingMessage {
  type: number;
  serial: number;
  flags?: number;
  path?: string;
  interface?: string;
  member?: string;
  errorName?: string;
  replySerial?: number;
  destination?: string;
  signature?: string;
  body?: readonly DBusValue[];
}

export function marshalMessage(message: OutgoingMessage): Buffer {
  const signature = message.signature ?? '';
  const body = marshalBody(signature, message.body ?? []);
  const fields: [number, DBusVariant][] = [];
  if (message.path !== undefined) fields.push([HEADER.path, { signature: 'o', value: message.path }]);
  if (message.interface !== undefined)
    fields.push([HEADER.interface, { signature: 's', value: message.interface }]);
  if (message.member !== undefined) fields.push([HEADER.member, { signature: 's', value: message.member }]);
  if (message.errorName !== undefined)
    fields.push([HEADER.errorName, { signature: 's', value: message.errorName }]);
  if (message.replySerial !== undefined) {
    fields.push([HEADER.replySerial, { signature: 'u', value: message.replySerial }]);
  }
  if (message.destination !== undefined) {
    fields.push([HEADER.destination, { signature: 's', value: message.destination }]);
  }
  if (signature) fields.push([HEADER.signature, { signature: 'g', value: signature }]);

  const header = new Writer();
  header.byte('l'.charCodeAt(0));
  header.byte(message.type);
  header.byte(message.flags ?? 0);
  header.byte(1);
  header.uint32(body.length);
  header.uint32(message.serial);
  header.value('a(yv)', fields);
  header.align(8);
  return Buffer.concat([header.toBuffer(), body]);
}

// --- Reading -----------------------------------------------------------------------------------------

class Reader {
  offset: number;

  constructor(
    private readonly buffer: Buffer,
    private readonly littleEndian: boolean,
    offset = 0,
    /** Where alignment counts from: the start of the message. */
    private readonly origin = 0,
  ) {
    this.offset = offset;
  }

  align(alignment: number): void {
    const relative = this.offset - this.origin;
    this.offset += (alignment - (relative % alignment)) % alignment;
  }

  private need(bytes: number): void {
    if (this.offset + bytes > this.buffer.length) throw new Error('Truncated D-Bus message.');
  }

  byte(): number {
    this.need(1);
    return this.buffer.readUInt8(this.offset++);
  }

  uint32(): number {
    this.align(4);
    this.need(4);
    const value = this.littleEndian
      ? this.buffer.readUInt32LE(this.offset)
      : this.buffer.readUInt32BE(this.offset);
    this.offset += 4;
    return value;
  }

  int32(): number {
    this.align(4);
    this.need(4);
    const value = this.littleEndian
      ? this.buffer.readInt32LE(this.offset)
      : this.buffer.readInt32BE(this.offset);
    this.offset += 4;
    return value;
  }

  string(): string {
    const length = this.uint32();
    this.need(length + 1);
    const value = this.buffer.toString('utf8', this.offset, this.offset + length);
    this.offset += length + 1;
    return value;
  }

  signature(): string {
    const length = this.byte();
    this.need(length + 1);
    const value = this.buffer.toString('ascii', this.offset, this.offset + length);
    this.offset += length + 1;
    return value;
  }

  value(type: string): DBusValue {
    switch (type[0]) {
      case 'y':
        return this.byte();
      case 'b':
        return this.uint32() !== 0;
      case 'u':
        return this.uint32();
      case 'i':
        return this.int32();
      case 's':
      case 'o':
        return this.string();
      case 'g':
        return this.signature();
      case 'v': {
        const signature = this.signature();
        return { signature, value: this.value(signature) };
      }
      case 'a': {
        const element = type.slice(1);
        const length = this.uint32();
        this.align(alignmentOf(element));
        const end = this.offset + length;
        this.need(length);
        const items: DBusValue[] = [];
        while (this.offset < end) items.push(this.value(element));
        if (this.offset !== end) throw new Error('D-Bus array length mismatch.');
        return items;
      }
      case '(':
      case '{': {
        this.align(8);
        return splitSignature(type.slice(1, -1)).map((member) => this.value(member));
      }
      default:
        throw new Error(`Unsupported D-Bus type '${type}'.`);
    }
  }
}

/** Bytes the message at the start of `buffer` needs, or null while its fixed header is incomplete. */
export function messageLength(buffer: Buffer): number | null {
  if (buffer.length < 16) return null;
  const little = buffer[0] === 'l'.charCodeAt(0);
  if (!little && buffer[0] !== 'B'.charCodeAt(0)) throw new Error('Not a D-Bus message.');
  const bodyLength = little ? buffer.readUInt32LE(4) : buffer.readUInt32BE(4);
  const fieldsLength = little ? buffer.readUInt32LE(12) : buffer.readUInt32BE(12);
  const headerLength = 16 + fieldsLength;
  return headerLength + ((8 - (headerLength % 8)) % 8) + bodyLength;
}

export function unmarshalMessage(buffer: Buffer): DBusMessage {
  const little = buffer[0] === 'l'.charCodeAt(0);
  const reader = new Reader(buffer, little, 1);
  const type = reader.byte();
  const flags = reader.byte();
  reader.byte(); // protocol version
  const bodyLength = reader.uint32();
  const serial = reader.uint32();
  const fields = reader.value('a(yv)') as [number, DBusVariant][];
  reader.align(8);
  const message: DBusMessage = { type, flags, serial, signature: '', body: [] };
  for (const [code, variant] of fields) {
    const value = variant.value;
    if (code === HEADER.path && typeof value === 'string') message.path = value;
    else if (code === HEADER.interface && typeof value === 'string') message.interface = value;
    else if (code === HEADER.member && typeof value === 'string') message.member = value;
    else if (code === HEADER.errorName && typeof value === 'string') message.errorName = value;
    else if (code === HEADER.replySerial && typeof value === 'number') message.replySerial = value;
    else if (code === HEADER.destination && typeof value === 'string') message.destination = value;
    else if (code === HEADER.sender && typeof value === 'string') message.sender = value;
    else if (code === HEADER.signature && typeof value === 'string') message.signature = value;
  }
  const bodyStart = reader.offset;
  if (bodyStart + bodyLength > buffer.length) throw new Error('Truncated D-Bus message.');
  const body = new Reader(buffer.subarray(0, bodyStart + bodyLength), little, bodyStart);
  message.body = splitSignature(message.signature).map((member) => body.value(member));
  return message;
}

// --- Connection --------------------------------------------------------------------------------------

/** The first unix socket in a bus address such as `unix:path=/run/user/1000/bus,guid=…`. */
export function socketPathFromAddress(address: string): string | null {
  for (const entry of address.split(';')) {
    const colon = entry.indexOf(':');
    if (colon < 0 || entry.slice(0, colon) !== 'unix') continue;
    const params = new Map<string, string>();
    for (const pair of entry.slice(colon + 1).split(',')) {
      const equals = pair.indexOf('=');
      if (equals > 0) params.set(pair.slice(0, equals), decodeURIComponent(pair.slice(equals + 1)));
    }
    const path = params.get('path');
    if (path) return path;
    const abstract = params.get('abstract');
    if (abstract) return `\0${abstract}`;
  }
  return null;
}

export class DBusError extends Error {
  constructor(
    override readonly name: string,
    message: string,
  ) {
    super(message);
  }
}

export interface CallOptions {
  destination: string;
  path: string;
  interface: string;
  member: string;
  signature?: string;
  body?: readonly DBusValue[];
}

/** One authenticated connection to a bus. */
export class DBusConnection {
  private serial = 0;
  private buffered: Buffer = Buffer.alloc(0);
  private readonly pending = new Map<
    number,
    { resolve: (m: DBusMessage) => void; reject: (e: Error) => void }
  >();
  private readonly listeners = new Set<(message: DBusMessage) => void>();
  private closed = false;
  uniqueName = '';

  private constructor(private readonly socket: Socket) {
    socket.on('data', (chunk: Buffer) => this.receive(chunk));
    socket.on('close', () => this.fail(new Error('The D-Bus connection closed.')));
    socket.on('error', (error) => this.fail(error));
  }

  /** Connects, authenticates as this user and says Hello, which names the connection. */
  static async open(socketPath: string, uid: number): Promise<DBusConnection> {
    const socket = await new Promise<Socket>((resolve, reject) => {
      const s = connect({ path: socketPath }, () => {
        s.off('error', reject);
        resolve(s);
      });
      s.once('error', reject);
    });
    try {
      await authenticate(socket, uid);
    } catch (error) {
      socket.destroy();
      throw error;
    }
    const connection = new DBusConnection(socket);
    const reply = await connection.call({
      destination: 'org.freedesktop.DBus',
      path: '/org/freedesktop/DBus',
      interface: 'org.freedesktop.DBus',
      member: 'Hello',
    });
    connection.uniqueName = String(reply.body[0]);
    return connection;
  }

  /** Calls a method and resolves with its reply; an error reply rejects with a DBusError. */
  call(options: CallOptions): Promise<DBusMessage> {
    if (this.closed) return Promise.reject(new Error('The D-Bus connection is closed.'));
    const serial = ++this.serial;
    const message = marshalMessage({ type: MESSAGE_TYPE.methodCall, serial, ...options });
    return new Promise((resolve, reject) => {
      this.pending.set(serial, { resolve, reject });
      this.socket.write(message);
    });
  }

  /** Sends a message that expects no reply (a signal, or a reply to a call this connection got). */
  send(message: Omit<OutgoingMessage, 'serial'>): void {
    if (this.closed) throw new Error('The D-Bus connection is closed.');
    const flags = message.type === MESSAGE_TYPE.methodCall ? FLAG_NO_REPLY_EXPECTED : (message.flags ?? 0);
    this.socket.write(marshalMessage({ ...message, flags, serial: ++this.serial }));
  }

  /** Every message that isn't a reply to one of this connection's calls: signals and incoming calls. */
  onMessage(listener: (message: DBusMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): void {
    if (this.closed) return;
    this.socket.end();
    this.fail(new Error('The D-Bus connection is closed.'));
  }

  private receive(chunk: Buffer): void {
    this.buffered = this.buffered.length ? Buffer.concat([this.buffered, chunk]) : chunk;
    try {
      for (;;) {
        const length = messageLength(this.buffered);
        if (length === null || this.buffered.length < length) return;
        const message = unmarshalMessage(this.buffered.subarray(0, length));
        this.buffered = this.buffered.subarray(length);
        this.dispatch(message);
      }
    } catch (error) {
      this.socket.destroy();
      this.fail(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private dispatch(message: DBusMessage): void {
    const isReply = message.type === MESSAGE_TYPE.methodReturn || message.type === MESSAGE_TYPE.error;
    const waiting =
      isReply && message.replySerial !== undefined ? this.pending.get(message.replySerial) : undefined;
    if (waiting && message.replySerial !== undefined) {
      this.pending.delete(message.replySerial);
      if (message.type === MESSAGE_TYPE.error) {
        const name = message.errorName ?? 'org.freedesktop.DBus.Error.Failed';
        waiting.reject(new DBusError(name, typeof message.body[0] === 'string' ? message.body[0] : name));
      } else {
        waiting.resolve(message);
      }
      return;
    }
    for (const listener of this.listeners) listener(message);
  }

  private fail(error: Error): void {
    this.closed = true;
    for (const waiting of this.pending.values()) waiting.reject(error);
    this.pending.clear();
  }
}

/** SASL EXTERNAL: the bus checks the socket's peer credentials against the uid sent here. */
async function authenticate(socket: Socket, uid: number): Promise<void> {
  const hexUid = Buffer.from(String(uid), 'ascii').toString('hex');
  const line = await new Promise<string>((resolve, reject) => {
    let received = '';
    const onData = (chunk: Buffer) => {
      received += chunk.toString('ascii');
      const end = received.indexOf('\r\n');
      if (end < 0) return;
      cleanup();
      resolve(received.slice(0, end));
    };
    const onClose = () => {
      cleanup();
      reject(new Error('The D-Bus bus closed the connection while authenticating.'));
    };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('close', onClose);
      socket.off('error', onClose);
    };
    socket.on('data', onData);
    socket.on('close', onClose);
    socket.on('error', onClose);
    socket.write(Buffer.concat([Buffer.from([0]), Buffer.from(`AUTH EXTERNAL ${hexUid}\r\n`, 'ascii')]));
  });
  if (!line.startsWith('OK ')) throw new Error(`The D-Bus bus refused authentication: ${line}`);
  socket.write('BEGIN\r\n');
}
