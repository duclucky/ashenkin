export type ArchiveDeployment = {
  addresses: Record<string, string | null>
  legacy?: Record<string, string>
  settlementWorld?: string
}

export function deploymentView<T extends ArchiveDeployment>(release: T, archive: boolean): T {
  if (!archive || !release.legacy?.ChimeraColosseum) return release
  return {
    ...release,
    settlementWorld: 'ashenkin',
    addresses: {
      ...release.addresses,
      ChimeraColosseum: release.legacy.ChimeraColosseum,
      ChimeraSeason: release.legacy.ChimeraSeason ?? release.addresses.ChimeraSeason,
    },
  }
}
