import { isAddress, keccak256, type Hex } from 'viem'
export type Replacement = { hash: Hex; signer: string; nonce: number; calldataHash: Hex }
export function settlementReplacement(value: unknown, previous: Hex): Replacement | null {
  const v = value as Partial<Replacement> & { replaces?: unknown }
  if (!v || v.hash === previous || !/^0x[0-9a-f]{64}$/i.test(v.hash ?? '') ||
    !Array.isArray(v.replaces) || !v.replaces.includes(previous) || !isAddress(v.signer ?? '') ||
    !Number.isSafeInteger(v.nonce) || v.nonce! < 0 || !/^0x[0-9a-f]{64}$/i.test(v.calldataHash ?? '')) return null
  return { hash: v.hash!, signer: v.signer!, nonce: v.nonce!, calldataHash: v.calldataHash! }
}
export function verifySettlementReplacement(evidence: Replacement, tx: {
  hash: string; from: string; nonce: number; chainId?: number; input: Hex; value: bigint; to: string | null
}, destination?: string) {
  if (tx.hash !== evidence.hash || tx.from.toLowerCase() !== evidence.signer.toLowerCase() ||
    tx.nonce !== evidence.nonce || tx.chainId !== 11155111 || tx.value !== 0n ||
    keccak256(tx.input) !== evidence.calldataHash || (destination && tx.to?.toLowerCase() !== destination.toLowerCase())) {
    throw new Error('The replacement transaction does not match the original settlement.')
  }
}
