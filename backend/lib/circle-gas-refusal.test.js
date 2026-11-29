
const {test}=require('node:test'),assert=require('node:assert/strict');
const {circleKeepers}=require('./circle-keepers');
const {hatchData,lab}=require('./keeper-chain');
const keeper={id:'keeper',circle_id:'wallet',address:'0x7777777777777777777777777777777777777777'};
const hash='0x'+'44'.repeat(32);
function setup(patch={},overrides={}){
 const tx={id:'tx',walletId:'wallet',sourceAddress:keeper.address,blockchain:'ETH-SEPOLIA',state:'FAILED',
  errorReason:'INSUFFICIENT_NATIVE_TOKEN',contractAddress:lab,callData:hatchData,
  estimatedFee:{gasLimit:'2358832',maxFee:'0.060480031'},...patch};
 const chain={call:async()=>({data:'0x'}),getBalance:async()=>240270221321895n,getTransactionCount:async()=>7,...overrides};
 const client={getTransaction:async()=>({data:{transaction:tx}})};
 return{tx,chain,adapter:circleKeepers({},client,chain)};
}
test('provider gas reservation refusal with enough chain gas is recoverable only before broadcast',async()=>{
 const f=setup(),r=await f.adapter.status(keeper,'tx');
 assert.equal(r.failed,true);assert.equal(r.code,'CIRCLE_GAS_RESERVED');assert.equal(r.notSubmitted,true);assert.equal(r.retryable,true);
 assert.ok(r.retryAfterSeconds>=30);assert.equal(r.hash,null);
});
test('a real native gas shortfall is surfaced for funding instead of a reservation retry',async()=>{
 const r=await setup({}, {getBalance:async()=>1n}).adapter.status(keeper,'tx');
 assert.equal(r.code,'GAS_BALANCE_LOW');assert.equal(r.notSubmitted,true);assert.notEqual(r.retryable,true);
});
test('a pending nonce, revert, absent fee, unknown RPC or malformed broadcast hash cannot authorize gas recovery',async()=>{
 for(const [patch,chain] of [
  [{txHash:hash},{}],[{txHash:'malformed'},{}],[{estimatedFee:null},{}],
  [{errorReason:'UNKNOWN'},{}],[{state:'DENIED'},{}],
  [{},{getTransactionCount:async({blockTag})=>blockTag==='pending'?8:7}],
  [{},{call:async()=>{throw Error('revert')}}],
  [{},{getBalance:async()=>{throw Error('RPC unavailable')}}],
 ]){
  const r=await setup(patch,chain).adapter.status(keeper,'tx');assert.notEqual(r.retryable,true);
 }
});
