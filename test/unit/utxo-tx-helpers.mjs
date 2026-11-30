// 测试辅助：解析 SegWit v1 原始交易（仅用于断言，不参与生产逻辑）。
export function parseSegwitTx(rawHex) {
  const b = Buffer.from(String(rawHex || ''), 'hex');
  let o = 0;
  const u32 = () => {
    const v = b.readUInt32LE(o);
    o += 4;
    return v;
  };
  const u64 = () => {
    const v = b.readBigUInt64LE(o);
    o += 8;
    return v;
  };
  const varint = () => {
    const n = b[o];
    o += 1;
    if (n < 0xfd) return n;
    if (n === 0xfd) {
      const v = b.readUInt16LE(o);
      o += 2;
      return v;
    }
    if (n === 0xfe) {
      const v = b.readUInt32LE(o);
      o += 4;
      return v;
    }
    throw new Error('unsupported varint');
  };
  const version = u32();
  const marker = b[o];
  const flag = b[o + 1];
  o += 2;
  const inputCount = varint();
  const inputs = [];
  for (let i = 0; i < inputCount; i += 1) {
    const txid = Buffer.from(b.subarray(o, o + 32)).reverse().toString('hex');
    o += 32;
    const vout = u32();
    const scriptLen = varint();
    o += scriptLen;
    o += 4; // sequence
    inputs.push({ txid, vout });
  }
  const outputCount = varint();
  const outputs = [];
  for (let i = 0; i < outputCount; i += 1) {
    const value = u64();
    const spkLen = varint();
    const spk = Buffer.from(b.subarray(o, o + spkLen));
    o += spkLen;
    outputs.push({ value, spk });
  }
  const witnesses = [];
  for (let i = 0; i < inputCount; i += 1) {
    const items = varint();
    const stack = [];
    for (let j = 0; j < items; j += 1) {
      const len = varint();
      stack.push(Buffer.from(b.subarray(o, o + len)));
      o += len;
    }
    witnesses.push(stack);
  }
  const locktime = u32();
  return { version, marker, flag, inputs, outputs, witnesses, locktime };
}

export function sumOutputs(outputs) {
  return outputs.reduce((sum, out) => sum + out.value, 0n);
}
