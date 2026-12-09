import type { Address, Hex } from 'viem'
import { api } from '../lib/api'
import { SETTLEMENT_WORLD, publicClient, readSentReceipt, type Sent } from './chain'

import { settlementReplacement, verifySettlementReplacement, type Replacement } from './settlement-replacement'

type Kind = 'battle' | 'egg' | 'training'
type Step = (text: string, hash?: string) => void

export async function sponsoredSettlement(kind: Kind, id: number, handles: Hex[], step: Step): Promise<Sent | null> {
  if (typeof window === 'undefined') return null
  step('Checking the Zama proof for automatic settlement…')
  let response: Response
  try {
    const request = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ world: SETTLEMENT_WORLD, kind, id, handles }),
    }
    const url = api('settlement')
    const post = () => fetch(url, {...request, signal: AbortSignal.timeout(70_000)})
    response = await post()
    for (let attempt = 0; response.status === 429 && attempt < 3; attempt++) {
      step('Your action is still running. Synchronizing the sponsor…')
      const seconds = Number(response.headers.get('Retry-After'))
      await new Promise(resolve => setTimeout(resolve, Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, 5000) : 1500))
      response = await post()
    }
    if (response.status === 409 && kind === 'battle') {
      // The browser and sponsor can briefly see different heads after the hunt is mined.
      step('Sepolia is syncing your fight…')
      await new Promise(resolve => setTimeout(resolve, 1500))
      response = await post()
    }
  } catch {
    throw new Error('Automatic settlement could not be reached. Check the Inbox for the current status.')
  }
  if (response.status === 404 || response.status === 501) return null
  if (response.status === 409) throw new Error('The pending action changed on Sepolia. Check the Inbox for the current status.')
  if (!response.ok) throw new Error('Automatic settlement is unavailable. You can finish this action manually from the Inbox.')
  const data = await response.json() as { hash?: Hex }
  if (!data.hash || !/^0x[0-9a-f]{64}$/i.test(data.hash)) throw new Error('The settlement response did not contain a transaction. Check the Inbox.')
  step('Sent — automatic settlement is waiting for Sepolia…', data.hash)
  return followReceipt(data.hash, kind, id, handles, step)
}

export function settlementEvent(sent: Sent, address: Address, id: number, choices: Record<string, string>) {
  const event = sent.events.find(entry => (
    entry.address.toLowerCase() === address.toLowerCase()
    && Object.prototype.hasOwnProperty.call(choices, entry.eventName)
    && entry.args?.[choices[entry.eventName]] === BigInt(id)
  ))
  if (!event) throw new Error('Sepolia did not confirm the expected settlement. Check the Inbox.')
  return event
}

async function followReceipt(initial: Hex, kind: Kind, id: number, handles: Hex[], step: Step): Promise<Sent> {
  let hash = initial
  let replacement: Replacement | null = null
  let destination: string | undefined
  const deadline = Date.now() + 180_000
  const query = new URLSearchParams({ world: SETTLEMENT_WORLD, kind, id: String(id), handles: handles.join(',') })
  // Resolve the original destination if available; a dropped original hash still
  // has a job-scoped server lineage and exact calldata digest for validation.
  try { destination = (await publicClient.getTransaction({ hash })).to ?? undefined } catch { /* It can already be replaced. */ }
  while (Date.now() < deadline) {
    let mined = false
    try {
      await publicClient.getTransactionReceipt({ hash })
      mined = true
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'TransactionReceiptNotFoundError') throw error
    }
    if (mined) {
      if (replacement) verifySettlementReplacement(replacement, await publicClient.getTransaction({ hash }), destination)
      return readSentReceipt(hash)
    }
    try {
      const response = await fetch(api('settlement') + '?' + query, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
      if (response.ok) {
        const known = settlementReplacement(await response.json(), hash)
        if (known) {
          replacement = known
          hash = known.hash
          step('The sponsor adjusted the gas fee. Waiting for Sepolia…', hash)
        }
      }
    } catch { /* Keep checking the known signed transaction, without resubmission. */ }
    await new Promise(resolve => setTimeout(resolve, 2200))
  }
  throw new Error('Sepolia is still processing this settlement. Check the Inbox to continue; your action has not been sent twice.')
}
