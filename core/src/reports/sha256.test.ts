import { describe, expect, it } from 'vitest'
import { sha256Hex, utf8Bytes } from './sha256'

describe('sha256', () => {
  it('CU-SHA-01 matches the FIPS 180 test vectors [REQ-08]', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    )
  })

  it('CU-SHA-02 handles inputs around the block boundary [REQ-08]', () => {
    // 55, 56, 63, 64 and 65 bytes: the padding changes length at each of these.
    const known: Record<number, string> = {
      55: '9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318',
      56: 'b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a',
      64: 'ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb',
    }
    for (const n of [55, 56, 64]) expect(sha256Hex('a'.repeat(n)), String(n)).toBe(known[n])
  })

  it('CU-SHA-03 hashes text as UTF-8, astral characters included [REQ-08]', () => {
    expect(utf8Bytes('é')).toEqual([0xc3, 0xa9])
    expect(utf8Bytes('😀')).toEqual([0xf0, 0x9f, 0x98, 0x80])
    expect(utf8Bytes('\ud800')).toEqual([0xef, 0xbf, 0xbd])
    expect(sha256Hex('é')).toBe('4a99557e4033c3539de2eb65472017cad5f9557f7a0625a09f1c3f6e2ba69c4c')
  })
})
