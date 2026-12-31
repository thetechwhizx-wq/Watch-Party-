// Minimal zero-dependency QR Code SVG generator (Byte mode, EC level L, Versions 1-6).
// Produces standards-compliant scannable SVGs for room invite links even offline/on LAN.
(() => {
  // GF(256) arithmetic with primitive polynomial 0x11d.
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  const gfMul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

  function rsGenerator(deg) {
    let poly = [1];
    for (let i = 0; i < deg; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const r = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], r);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecCount) {
    const gen = rsGenerator(ecCount);
    const out = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ out[0];
      out.copyWithin(0, 1);
      out[ecCount - 1] = 0;
      if (factor) {
        for (let j = 0; j < ecCount; j++) out[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return out;
  }

  // Version table: [dataCodewords, ecPerBlock, blocks, alignmentCenters]
  const VERSIONS = [
    null,
    [19, 7, 1, []],          // V1: 21x21, max 17 bytes
    [34, 10, 1, [6, 18]],    // V2: 25x25, max 32 bytes
    [55, 15, 1, [6, 22]],    // V3: 29x29, max 53 bytes
    [80, 20, 1, [6, 26]],    // V4: 33x33, max 78 bytes
    [108, 26, 1, [6, 30]],   // V5: 37x37, max 106 bytes
    [136, 18, 2, [6, 34]]    // V6: 41x41, max 134 bytes
  ];

  // Format strings for EC level L (01) and masks 0..7, precomputed with BCH(15,5) + mask 0x5412.
  const FORMAT_L = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976];

  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    const out = [];
    for (let i = 0; i < str.length; i++) out.push(str.charCodeAt(i) & 0xff);
    return new Uint8Array(out);
  }

  function encodeMatrix(text) {
    const bytes = toUtf8Bytes(String(text || ''));
    let ver = 0;
    for (let v = 1; v < VERSIONS.length; v++) {
      if (bytes.length + 2 <= VERSIONS[v][0]) { ver = v; break; }
    }
    if (!ver) return null;

    const [totalData, ecPerBlock, numBlocks, align] = VERSIONS[ver];
    const bits = [];
    const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);
    for (let i = 0; i < 4 && bits.length < totalData * 8; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let cw = 0;
      for (let j = 0; j < 8; j++) cw = (cw << 1) | bits[i + j];
      codewords.push(cw);
    }
    const pads = [0xec, 0x11];
    let p = 0;
    while (codewords.length < totalData) { codewords.push(pads[p++ & 1]); }

    // Split into blocks & compute RS EC
    const blockSize = totalData / numBlocks;
    const dataBlocks = [];
    const ecBlocks = [];
    for (let b = 0; b < numBlocks; b++) {
      const slice = codewords.slice(b * blockSize, (b + 1) * blockSize);
      dataBlocks.push(slice);
      ecBlocks.push(rsEncode(slice, ecPerBlock));
    }
    const stream = [];
    for (let i = 0; i < blockSize; i++) for (let b = 0; b < numBlocks; b++) stream.push(dataBlocks[b][i]);
    for (let i = 0; i < ecPerBlock; i++) for (let b = 0; b < numBlocks; b++) stream.push(ecBlocks[b][i]);

    const size = ver * 4 + 17;
    const mod = Array.from({ length: size }, () => new Int8Array(size).fill(-1)); // -1 unset
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    const setMod = (r, c, val, fn = false) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      mod[r][c] = val ? 1 : 0;
      if (fn) isFunc[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const on = r >= 0 && r <= 6 && c >= 0 && c <= 6 &&
            (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
          setMod(r0 + r, c0 + c, on ? 1 : 0, true);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    for (const r of align) {
      for (const c of align) {
        if ((r < 9 && c < 9) || (r < 9 && c > size - 10) || (r > size - 10 && c < 9)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const on = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setMod(r + dr, c + dc, on ? 1 : 0, true);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setMod(6, i, i % 2 === 0 ? 1 : 0, true);
      setMod(i, 6, i % 2 === 0 ? 1 : 0, true);
    }

    // Dark module & reserve format info
    setMod(size - 8, 8, 1, true);
    for (let i = 0; i < 9; i++) {
      if (!isFunc[8][i]) setMod(8, i, 0, true);
      if (!isFunc[i][8]) setMod(i, 8, 0, true);
    }
    for (let i = 0; i < 8; i++) {
      setMod(8, size - 1 - i, 0, true);
      if (i < 7) setMod(size - 1 - i, 8, 0, true);
    }

    // Place data bits in zig-zag order
    const allBits = [];
    for (const cw of stream) for (let i = 7; i >= 0; i--) allBits.push((cw >> i) & 1);
    let bitIdx = 0;
    let upward = true;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let rowStep = 0; rowStep < size; rowStep++) {
        const r = upward ? size - 1 - rowStep : rowStep;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!isFunc[r][c]) {
            mod[r][c] = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
          }
        }
      }
      upward = !upward;
    }

    // Apply mask 0 ((r + c) % 2 === 0) — simple, crisp, universal.
    const mask = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && ((r + c) % 2 === 0)) mod[r][c] ^= 1;
      }
    }

    // Write format info
    const fmt = FORMAT_L[mask];
    const fmtBit = i => (fmt >> i) & 1;
    for (let i = 0; i <= 5; i++) setMod(8, i, fmtBit(14 - i), true);
    setMod(8, 7, fmtBit(8), true);
    setMod(8, 8, fmtBit(7), true);
    setMod(7, 8, fmtBit(6), true);
    for (let i = 0; i <= 5; i++) setMod(5 - i, 8, fmtBit(5 - i), true);
    for (let i = 0; i <= 7; i++) setMod(size - 1 - i, 8, fmtBit(14 - i), true);
    for (let i = 0; i <= 7; i++) setMod(8, size - 8 + i, fmtBit(7 - i), true);

    return { size, mod };
  }

  window.renderQrSvg = function renderQrSvg(text, px = 196, fg = '#101319', bg = '#f8f5ec') {
    const res = encodeMatrix(text);
    if (!res) return '';
    const { size, mod } = res;
    const quiet = 3;
    const total = size + quiet * 2;
    let d = '';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (mod[r][c] === 1) d += `M${c + quiet},${r + quiet}h1v1h-1z`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="Room invite QR code"><rect width="${total}" height="${total}" rx="1.4" fill="${bg}"/><path d="${d}" fill="${fg}"/></svg>`;
  };
})();
