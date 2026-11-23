const {test}=require('node:test'),assert=require('node:assert/strict')
const {parseAbi,encodeFunctionData}=require('viem')
const path=require.resolve('./ashenkin.json'),release=require('./ashenkin.json')
const archived='0x1234567890123456789012345678901234567890'
require.cache[path].exports={...release,legacy:{ChimeraColosseum:archived,ChimeraSeason:'0x9876543210987654321098765432109876543210'}}
const {gameCall,labKeyData}=require('./keeper-chain')
const player='0x1111111111111111111111111111111111111111'
const calldata=(signature,args)=>encodeFunctionData({abi:parseAbi(['function '+signature]),functionName:signature.split('(')[0],args})
test('archived keeper access can recover stakes and settle but cannot create new deposits or spawns',()=>{
 assert.equal(gameCall(player,archived,calldata('withdrawDefender(uint256)',[1n])).name,'withdrawDefender')
 assert.equal(gameCall(player,archived,calldata('settle(uint256,bytes,bytes)',[1n,'0x01','0x02'])).name,'settle')
 assert.throws(()=>gameCall(player,archived,calldata('explore(uint256,bytes32,bytes)',[1n,'0x'+'11'.repeat(32),'0x01'])),/unavailable/)
 assert.throws(()=>gameCall(player,archived,calldata('registerDefender(uint256,bytes32,bytes32,bytes)',[1n,'0x'+'11'.repeat(32),'0x'+'22'.repeat(32),'0x01'])),/unavailable/)
})
test('archive keys use the archived arena within the ten-contract decryption scope',()=>{
 const params={publicKey:'0x'+'11'.repeat(32),start:Math.floor(Date.now()/1000),days:7}
 const current=labKeyData(params),old=labKeyData({...params,archive:true})
 assert.equal(old.message.contractAddresses.length,10)
 assert.ok(old.message.contractAddresses.includes(archived.toLowerCase()))
 assert.ok(!old.message.contractAddresses.includes(release.addresses.ChimeraColosseum.toLowerCase()))
 assert.ok(current.message.contractAddresses.includes(release.addresses.ChimeraColosseum.toLowerCase()))
 assert.throws(()=>labKeyData({...params,archive:'true'}),/scope/)
})
