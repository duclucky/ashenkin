export class KeeperEstimateRetry extends Error {
  constructor(message: string, readonly retryAfterMs = 3000) { super(message) }
}

export function failedKeeperAction(result: { failed: boolean; hash?: string | null; retryable?: boolean; code?: string; retryAfterSeconds?: number }) {
  if (!result.failed) return
  if (!result.hash && result.retryable === true) {
    const wait = Number.isFinite(result.retryAfterSeconds) ? Math.max(3, Math.min(120, result.retryAfterSeconds!)) * 1000 : 3000
    throw new KeeperEstimateRetry('Circle is catching up with Sepolia.', wait)
  }
  if (!result.hash && result.code === 'GAS_BALANCE_LOW') throw new Error('Your game wallet needs Sepolia ETH. Use the daily faucet, then retry this action.')
  throw new Error('Circle could not execute this action. Check your Sepolia ETH and try again.')
}

export async function withKeeperRetry<T>(
  action: () => Promise<T>,
  onRetry: () => void,
  pause: (milliseconds: number) => Promise<void> = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await action() } catch (error) {
      if (!(error instanceof KeeperEstimateRetry) || attempt >= 2) throw error
      onRetry()
      await pause(error.retryAfterMs)
    }
  }
}
