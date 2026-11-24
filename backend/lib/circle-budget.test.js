const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {circleKeepers}=require('./circle-keepers');
const keeper={id:randomUUID(),circle_id:randomUUID(),address:'0x7777777777777777777777777777777777777777'};
function fixture(){
 const state={pending:[],sends:0,balance:1000000000000000n,pages:null,block:100n,blockHash:'0x'+'aa'.repeat(32),nonce:10,balanceBlocks:[],receipts:new Map(),transactions:new Map(),canonical:new Map()};
 const rows=new Map();
 const client={listTransactions:async({walletIds,pageAfter})=>{assert.deepEqual(walletIds,[keeper.circle_id]);return{data:state.pages?state.pages(pageAfter):{transactions:state.pending}}},estimateContractExecutionFee:async()=>({data:{medium:{priorityFee:'1',maxFee:'1'}}}),createContractExecutionTransaction:async()=>{state.sends++;return{data:{id:randomUUID(),state:'INITIATED'}}}};
 client.getTransaction=async({id})=>({data:{transaction:rows.get(id)}});
 const chain={estimateGas:async()=>100000n,
  getBlock:async({blockNumber})=>blockNumber==null||blockNumber===state.block?{number:state.block,hash:state.blockHash}:state.canonical.get(String(blockNumber)),
  getBalance:async request=>{state.balanceBlocks.push(request);return state.balance},
  getTransactionCount:async()=>state.nonce,
  getTransactionReceipt:async({hash})=>state.receipts.get(hash),
  getTransaction:async({hash})=>state.transactions.get(hash)};

 const adapter=circleKeepers({},client,chain);
 const row=(id,status='SENT',gasLimit='900000')=>{const value={id,walletId:keeper.circle_id,blockchain:'ETH-SEPOLIA',sourceAddress:keeper.address,state:status,estimatedFee:{gasLimit,maxFee:'1'}};rows.set(id,value);return value};
 const mined=(status='CONFIRMED')=>{
  const pending=row('mined',status),hash='0x'+'11'.repeat(32),blockHash='0x'+'22'.repeat(32);
  pending.txHash=hash;state.pending=[pending];
  const receipt={transactionHash:hash,from:keeper.address,status:'success',blockNumber:98n,blockHash};
  const tx={hash,from:keeper.address,chainId:11155111,nonce:9,blockNumber:98n,blockHash};
  state.receipts.set(hash,receipt);state.transactions.set(hash,tx);state.canonical.set('98',{number:98n,hash:blockHash});
  return{pending,receipt,tx,hash};
 };
 return{state,client,chain,row,mined,send:()=>adapter.execute(keeper,{id:randomUUID()},{address:keeper.address,data:'0x'})};
}
test('Circle pending reservations prevent a new signature even when that call alone fits the chain balance',async()=>{const f=fixture();f.state.pending=[f.row('prior')];await assert.rejects(f.send(),e=>e.code==='CIRCLE_GAS_RESERVED'&&e.notSubmitted===true&&e.status===429);assert.equal(f.state.sends,0)});
test('a Circle confirmation without chain evidence remains reserved until the provider completes it',async()=>{const f=fixture();const row=f.row('prior','CONFIRMED');f.state.pending=[row];await assert.rejects(f.send(),e=>e.code==='CIRCLE_GAS_RESERVED');row.state='COMPLETE';await f.send();assert.equal(f.state.sends,1)});
test('an affordable pending reservation does not serialize other sends or count another wallet',async()=>{const f=fixture();f.state.pending=[f.row('small','SENT','100000'),{...f.row('foreign'),walletId:randomUUID()}];await f.send();assert.equal(f.state.sends,1)});
test('all pages of pending fees are counted and malformed reservations never authorize signing',async()=>{const f=fixture();f.state.pages=page=>page?{transactions:[f.row('second','SENT','500000')]}:{transactions:[f.row('first','SENT','500000')],nextPageAfter:'next'};await assert.rejects(f.send(),e=>e.code==='CIRCLE_GAS_RESERVED');f.state.pages=null;f.state.pending=[{...f.row('unknown'),estimatedFee:null}];await assert.rejects(f.send(),e=>e.code==='CIRCLE_GAS_RESERVED');assert.equal(f.state.sends,0)});
test('failed and cancelled requests reserve no gas, incoming transfers do not consume the wallet budget',async()=>{const f=fixture();f.state.pending=[f.row('failed','FAILED'),f.row('cancelled','CANCELLED'),{...f.row('inbound'),transactionType:'INBOUND'}];await f.send();assert.equal(f.state.sends,1)});


test('Circle list summaries omit fee fields, so pending details are read before admitting a new action',async()=>{
 const f=fixture();const summary={...f.row('summary','SENT','100000')};delete summary.estimatedFee;f.state.pending=[summary];let reads=0;
 f.client.getTransaction=async({id})=>{reads++;assert.equal(id,'summary');return{data:{transaction:f.row(id,'SENT','100000')}}};
 await f.send();assert.equal(f.state.sends,1);assert.equal(reads,1);
});


test('pending detail lookup refuses a mismatched wallet, chain or transaction ID',async()=>{
 for(const patch of [{id:'other'},{walletId:'other'},{blockchain:'ETH'}]){
  const f=fixture(),summary={...f.row('pending')};delete summary.estimatedFee;f.state.pending=[summary];
  f.client.getTransaction=async()=>({data:{transaction:{...f.row('pending'),...patch}}});
  await assert.rejects(f.send(),e=>e.code==='CIRCLE_GAS_RESERVED'&&e.notSubmitted);assert.equal(f.state.sends,0);
 }
});

test('insufficient balance and excessive gas expose distinct pre-signing refusal codes',async()=>{
 const poor=fixture();poor.state.balance=1n;
 await assert.rejects(poor.send(),e=>e.status===409&&e.code==='GAS_BALANCE_LOW'&&e.notSubmitted===true);
 assert.equal(poor.state.sends,0);
 const large=fixture();large.chain.estimateGas=async()=>16000001n;
 await assert.rejects(large.send(),e=>e.status===409&&e.code==='GAS_LIMIT_EXCEEDED'&&e.notSubmitted===true);
 assert.equal(large.state.sends,0);
});

test('verified mined transactions release reserve while Circle still reports them as pending',async()=>{
 for(const status of ['CONFIRMED','SENT']){
  const f=fixture();f.mined(status);await f.send();assert.equal(f.state.sends,1);
 }
});
test('a reverted mined transaction also releases its already-paid gas reserve',async()=>{
 const f=fixture(),m=f.mined();m.receipt.status='reverted';await f.send();assert.equal(f.state.sends,1);
});
test('balance is read at the pinned latest block instead of a pending state with fees deducted twice',async()=>{
 const f=fixture();await f.send();assert.equal(f.state.balanceBlocks.length,1);
 assert.deepEqual(f.state.balanceBlocks[0],{address:keeper.address,blockNumber:100n});
});
test('missing estimated fees can be reconciled only with complete verified mining evidence',async()=>{
 const f=fixture(),m=f.mined();delete m.pending.estimatedFee;
 await f.send();assert.equal(f.state.sends,1);
});
test('unmined, fresh, foreign, inconsistent and noncanonical receipts never release gas',async()=>{
 const cases=[
  f=>f.state.receipts.clear(),
  (_f,m)=>{m.receipt.blockNumber=99n;m.tx.blockNumber=99n},
  (_f,m)=>{m.receipt.blockNumber=101n;m.tx.blockNumber=101n},
  (_f,m)=>{m.receipt.from='0x8888888888888888888888888888888888888888'},
  (_f,m)=>{m.tx.from='0x8888888888888888888888888888888888888888'},
  (_f,m)=>{m.receipt.transactionHash='0x'+'33'.repeat(32)},
  (_f,m)=>{m.tx.hash='0x'+'33'.repeat(32)},
  (_f,m)=>{m.tx.chainId=1},
  (_f,m)=>{m.tx.nonce=10},
  (_f,m)=>{m.tx.blockHash='0x'+'33'.repeat(32)},
  (_f,m)=>{m.tx.blockNumber=97n},
  f=>f.state.canonical.set('98',{number:98n,hash:'0x'+'33'.repeat(32)}),
  (_f,m)=>{m.receipt.status='pending'},
  f=>{f.chain.getTransactionReceipt=async()=>{throw Error('RPC unavailable')}},
 ];
 for(const mutate of cases){
  const f=fixture(),m=f.mined();mutate(f,m);
  await assert.rejects(f.send(),e=>e.code==='CIRCLE_GAS_RESERVED'&&e.notSubmitted===true);assert.equal(f.state.sends,0);
 }
});
test('an anchor block reorg after reading the balance prevents signing',async()=>{
 const f=fixture();f.mined();const original=f.chain.getBlock;let reads=0;
 f.chain.getBlock=async args=>{const block=await original(args);if(args.blockNumber===100n&&++reads>=1)return{...block,hash:'0x'+'ff'.repeat(32)};return block};
 await assert.rejects(f.send(),e=>e.code==='CIRCLE_GAS_RESERVED'&&e.notSubmitted===true);assert.equal(f.state.sends,0);
});

test('unavailable or malformed chain snapshots refuse signing instead of treating missing data as zero reserve',async()=>{
 for(const patch of [
  {getBlock:async()=>null},
  {getBlock:async()=>{throw Error('RPC offline')}},
  {getBalance:async()=>null},
  {getTransactionCount:async()=>-1},
 ]){
  const f=fixture();Object.assign(f.chain,patch);
  await assert.rejects(f.send(),e=>e.code==='CIRCLE_GAS_RESERVED'&&e.notSubmitted===true);assert.equal(f.state.sends,0);
 }
});
