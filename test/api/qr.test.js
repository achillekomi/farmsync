// The QR encoder of the collar labels (public/js/qr.js), checked module by module against
// matrices made by a reference encoder (python "qrcode", level M, same mask), and the
// reading of a scanned text.
import { describe, it, expect } from 'vitest';
import { qrMatrix, qrSvg } from '../../public/js/qr.js';

const rows = (m) => m.map((r) => r.map((x) => (x ? '1' : '0')).join(''));
async function sha(m) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rows(m).join('\n')));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('QR codes', () => {
  it('a short collar number (version 1) matches the reference module for module', () => {
    expect(rows(qrMatrix('lapin L26-112', 6))).toEqual([
      '111111101101101111111', '100000101010001000001', '101110101101001011101', '101110100100101011101', '101110101011101011101',
      '100000100100001000001', '111111101010101111111', '000000000100000000000', '100111111101010010111', '011101000100101100100',
      '101111100011100100111', '010011010101000010100', '101001111001100000000', '000000001001001000110', '111111101110111010100',
      '100000101101101011111', '101110101001100101010', '101110101000011001000', '101110100001101110111', '100000100111111011111',
      '111111101110101000000',
    ]);
  });

  it('a collar link (version 3) and a long text (version 8: two block sizes, version bits) match too', async () => {
    expect(await sha(qrMatrix('https://farmsync.example/#/q/M26-07', 3))).toBe('562a939e0123a0420c1a6ee8d150a9468434fcbaa1c752ae336566c06081b997');
    expect(await sha(qrMatrix('x'.repeat(150), 5))).toBe('e17150c4a4f75f54d809a61e4855d3b4a7ddbe0426f02ef392806a7b5d1f779a');
  });

  it('picks the smallest version, any mask, and refuses what does not fit', () => {
    expect(qrMatrix('M26-07').length).toBe(21);
    expect(qrMatrix('https://farmsync.example.workers.dev/#/q/M26-07').length).toBe(33);
    expect(qrMatrix('é'.repeat(100)).length).toBe(57); // 200 bytes: version 10
    expect(() => qrMatrix('x'.repeat(214))).toThrow('qr_too_long');
    const svg = qrSvg('M26-07', 'M26-07');
    expect(svg).toMatch(/^<svg class="qr" viewBox="0 0 29 29"/);
    expect(svg).toContain('aria-label="M26-07"');
  });
});
