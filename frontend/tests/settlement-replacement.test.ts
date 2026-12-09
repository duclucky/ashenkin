import { expect, test } from 'bun:test'
import { keccak256, type Hex } from 'viem'
import { settlementReplacement, verifySettlementReplacement } from '../src/chimera/settlement-replacement'
const old = ('0x' + '11'.repeat(32)) as Hex
const hash = ('0x' + '22'.repeat(32)) as Hex
const input = '0x1234' as Hex
const signer = '0x' + '33'.repeat(20)
const to = '0x' + '44'.repeat(20)
const evidence = { hash, replaces: [old], signer, nonce: 9, calldataHash: keccak256(input) }
const tx = { hash, input, from: signer, nonce: 9, chainId: 11155111, value: 0n, to }
test('only the exact old hash in durable job lineage can advance a pending settlement', () => {
  expect(settlementReplacement(evidence, old)?.hash).toBe(hash)
  for (const patch of [{ replaces: [] }, { hash: 'invalid' }, { signer: 'bad' }, { nonce: -1 }, { nonce: 1.5 }, { calldataHash: '0x' }]) {
    expect(settlementReplacement({ ...evidence, ...patch }, old)).toBeNull()
  }
})
test('a replacement must preserve sender nonce chain calldata and zero transfer value', () => {
  expect(() => verifySettlementReplacement(evidence, tx, to)).not.toThrow()
  for (const patch of [{ from: to }, { nonce: 10 }, { chainId: 1 }, { input: '0xabcd' as Hex }, { value: 1n }, { to: signer }, { hash: old }]) {
    expect(() => verifySettlementReplacement(evidence, { ...tx, ...patch }, to)).toThrow()
  }
})
