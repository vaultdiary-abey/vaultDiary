// Records every random byte the app's crypto code draws, so another implementation (the iOS
// app) can replay exactly the same bytes and must then produce byte-identical output.
//
// The app only gets randomness through crypto.getRandomValues (src/crypto/bytes.ts), so wrapping
// that one function sees all of it. Nothing about the app's code changes.
import { concatBytes, toHex } from '../../src/crypto/bytes'

const webCrypto = globalThis.crypto
const realGetRandomValues = webCrypto.getRandomValues.bind(webCrypto)
let tape: Uint8Array[] | null = null

webCrypto.getRandomValues = (<T extends ArrayBufferView | null>(array: T): T => {
  realGetRandomValues(array as never)
  if (tape && array) {
    tape.push(new Uint8Array(array.buffer, array.byteOffset, array.byteLength).slice())
  }
  return array
}) as typeof webCrypto.getRandomValues

/** Runs fn and returns its value plus, as hex, every random byte it drew (in order). */
export async function recording<T>(fn: () => Promise<T>): Promise<{ value: T; random: string }> {
  if (tape) throw new Error('recording() does not nest')
  tape = []
  try {
    const value = await fn()
    return { value, random: toHex(concatBytes(...tape)) }
  } finally {
    tape = null
  }
}

/**
 * Deterministic test bytes: a 32-bit LCG (Numerical Recipes constants), top byte of each step.
 * Math.imul keeps the multiply exact in 32 bits so other languages can reproduce it.
 */
export function lcgBytes(size: number, seed: number): Uint8Array {
  const out = new Uint8Array(size)
  let x = seed >>> 0
  for (let i = 0; i < size; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0
    out[i] = x >>> 24
  }
  return out
}
