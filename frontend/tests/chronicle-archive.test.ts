
import {test,expect} from 'bun:test'
import {encodeAbiParameters,encodeEventTopics,type Address,type Log} from 'viem'
import {buildChronicle} from '../src/chimera/chronicle'
import release from '../src/chimera/contracts.ashenkin.json'
const old=release.legacy.ChimeraColosseum as Address,current=release.addresses.ChimeraColosseum as Address
const alice='0x1111111111111111111111111111111111111111',bob='0x2222222222222222222222222222222222222222'
const abi=release.abis.ChimeraColosseum
function event(address:Address,name:string,args:Record<string,unknown>,block:number):Log{
 const spec=abi.find(x=>x.type==='event'&&x.name===name)!
 const inputs=(spec as any).inputs
 return {address,topics:encodeEventTopics({abi:abi as any,eventName:name,args} as any),data:encodeAbiParameters(inputs.filter((x:any)=>!x.indexed),inputs.filter((x:any)=>!x.indexed).map((x:any)=>args[x.name])),blockNumber:BigInt(block),logIndex:0,transactionHash:('0x'+String(block).padStart(64,'0'))} as Log
}
test('interleaved battles with identical IDs retain the correct keeper in the combined history',()=>{
 const start=(address:Address,challenger:Address,block:number)=>event(address,'BattleStarted',{battleId:1n,kind:0,challenger,challengerId:10n,opponentId:20n,roundHandles:['0x'+'11'.repeat(32),'0x'+'22'.repeat(32),'0x'+'33'.repeat(32)]},block)
 const end=(address:Address,winner:Address,block:number)=>event(address,'BattleSettled',{battleId:1n,challengerWon:true,rounds:7,winner},block)
 const result=buildChronicle([start(old,alice,1),start(current,bob,2),end(old,alice,3),end(current,bob,4)])
 expect(result.keepers.find(x=>x.addr===alice)?.wins).toBe(1)
 expect(result.keepers.find(x=>x.addr===bob)?.wins).toBe(1)
})
