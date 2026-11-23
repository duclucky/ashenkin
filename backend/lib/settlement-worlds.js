function releaseWorlds(release) {
  const current = release.addresses
  const previous = release.legacy?.ChimeraColosseum ? {...current,...release.legacy} : current
  return {ashenkin: previous, ['ashenkin:'+current.ChimeraColosseum.toLowerCase()]: current}
}
module.exports = {releaseWorlds}
