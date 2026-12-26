// Shared kernel · Base64 编解码唯一实现（纯函数，零依赖）。
interface BufferPort {
  from(bytes: Uint8Array): { toString(encoding: string): string };
  from(text: string, encoding: string): Uint8Array;
}
declare const Buffer: BufferPort | undefined;

export function bytesToBase64(bytes: Uint8Array | ArrayBuffer | ArrayBufferView | ArrayLike<number>): string {
  const arr = bytes instanceof Uint8Array
    ? bytes
    : bytes instanceof ArrayBuffer
      ? new Uint8Array(bytes)
      : ArrayBuffer.isView(bytes)
        ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        : Uint8Array.from(bytes as ArrayLike<number>);
  if (typeof Buffer !== 'undefined') return Buffer.from(arr).toString('base64');
  let bin = '';
  for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

export function base64ToBytes(b64: unknown): Uint8Array {
  const raw = String(b64 === undefined || b64 === null ? '' : b64);
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(raw, 'base64'));
  const bin = atob(raw);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}
