const {test}=require('node:test'),assert=require('node:assert/strict')
const {releaseWorlds}=require('./settlement-worlds')
test('old acknowledgements stay bound to the archived contract while new jobs use a different durable key',()=>{
 const release={addresses:{ChimeraLab:'nft',ChimeraColosseum:'0xABC',ChimeraSeason:'new-season'},legacy:{ChimeraColosseum:'0xDEF',ChimeraSeason:'old-season'}}
 const worlds=releaseWorlds(release)
 assert.equal(worlds.ashenkin.ChimeraColosseum,'0xDEF')
 assert.equal(worlds.ashenkin.ChimeraLab,'nft')
 assert.equal(worlds['ashenkin:0xabc'].ChimeraColosseum,'0xABC')
 assert.equal(release.addresses.ChimeraColosseum,'0xABC')
})
