import {test,expect} from 'bun:test'
import {deploymentView} from '../src/chimera/deployment-view'
const release={addresses:{ChimeraLab:'nft',ChimeraColosseum:'current',ChimeraSeason:'current-season',ChimeraTraining:'training'},legacy:{ChimeraColosseum:'archive',ChimeraSeason:'archive-season'},settlementWorld:'ashenkin:current'}
test('normal play keeps the new arena and its address-scoped settlement world',()=>{expect(deploymentView(release,false)).toBe(release)})
test('archive switches only arena and season, keeping the same NFT collection and training',()=>{
 const archived=deploymentView(release,true)
 expect(archived.addresses).toEqual({...release.addresses,ChimeraColosseum:'archive',ChimeraSeason:'archive-season'})
 expect(archived.settlementWorld).toBe('ashenkin')
 expect(release.addresses.ChimeraColosseum).toBe('current')
})
test('old deployments without an archive stay unchanged',()=>{const old={addresses:{ChimeraColosseum:'old'}};expect(deploymentView(old,true)).toBe(old)})
