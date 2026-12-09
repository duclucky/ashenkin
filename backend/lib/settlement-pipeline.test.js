const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {privateKeyToAccount}=require('viem/accounts'),{parseAbi,encodeFunctionData,keccak256,parseTransaction}=require('viem');
const {createSettlementSponsor}=require('./settlement-sponsor');
const abi=parseAbi(['function settle(uint256,bytes,bytes)']),address='0x1111111111111111111111111111111111111111';
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sponsor-pipeline-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const account=privateKeyToAccount('0x'+'12'.repeat(32)),state={latest:10,pending:10,broadcasts:[],loseAck:false,fee:2n,now:Date.now(),balance:1000000000000000000n,receipts:new Map()};
 const client={estimateFeesPerGas:async()=>({maxFeePerGas:state.fee,maxPriorityFeePerGas:1n}),getBalance:async()=>state.balance,simulateContract:async()=>({}),estimateContractGas:async()=>100000n,getTransactionCount:async x=>x.blockTag==='pending'?state.pending:state.latest,getChainId:async()=>11155111,getBlockNumber:async()=>100n,sendRawTransaction:async x=>{state.broadcasts.push(x.serializedTransaction);if(state.loseAck)throw Error('provider acknowledgement lost');return keccak256(x.serializedTransaction)},getTransactionReceipt:async({hash})=>{if(state.receipts.has(hash))return state.receipts.get(hash);throw Object.assign(Error('pending'),{name:'TransactionReceiptNotFoundError'})},getTransaction:async({hash})=>{const raw=state.broadcasts.find(x=>keccak256(x)===hash);if(!raw)throw Object.assign(Error('not found'),{name:'TransactionNotFoundError'});const tx=parseTransaction(raw);return{...tx,value:tx.value??0n,hash,from:account.address,input:tx.data,chainId:tx.chainId}}};
 const options={journalFile:path.join(dir,'sponsor.sqlite'),pipeline:true,maxPending:8,now:()=>state.now,replacementAfterMs:60000,minPriorityFee:1n};const clients={client,account,wallet:{},maxFee:100n};const make=()=>createSettlementSponsor({},clients,options);return{state,client,account,make,options,dir,call:id=>({address,abi,functionName:'settle',args:[BigInt(id),'0x01','0x02']})}
}
test('three settlements receive different durable nonces before the first transaction is mined',async t=>{const f=fixture(t),s=f.make();t.after(()=>s.close());const hashes=await Promise.all([1,2,3].map(id=>s.send(f.call(id),{key:'battle:'+id})));assert.equal(new Set(hashes).size,3);assert.deepEqual(f.state.broadcasts.map(r=>parseTransaction(r).nonce),[10,11,12]);assert.equal(f.state.latest,10)});
test('a lost broadcast acknowledgement and a process restart reuse the exact signed transaction',async t=>{const f=fixture(t),s=f.make();f.state.loseAck=true;const hash=await s.send(f.call(1),{key:'battle:1'});assert.match(hash,/^0x[0-9a-f]{64}$/);const original=f.state.broadcasts[0];s.close();f.state.loseAck=false;const restored=f.make();t.after(()=>restored.close());assert.equal(await restored.send(f.call(1),{key:'battle:1'}),hash);assert.equal(f.state.broadcasts.at(-1),original);await restored.send(f.call(2),{key:'battle:2'});assert.equal(parseTransaction(f.state.broadcasts.at(-1)).nonce,11)});
test('the same job key cannot authorize different calldata',async t=>{const f=fixture(t),s=f.make();t.after(()=>s.close());await s.send(f.call(1),{key:'battle:1'});await assert.rejects(s.send(f.call(2),{key:'battle:1'}),/mismatch/)});
test('unknown pending transactions, expensive fees and exhausted pipeline slots refuse before signing',async t=>{const f=fixture(t),s=f.make();t.after(()=>s.close());f.state.pending=11;await assert.rejects(s.send(f.call(1),{key:'battle:1'}));assert.equal(f.state.broadcasts.length,0);f.state.pending=10;f.state.fee=101n;await assert.rejects(s.send(f.call(1),{key:'battle:1'}));assert.equal(f.state.broadcasts.length,0);f.state.fee=2n;for(let id=1;id<=8;id++)await s.send(f.call(id),{key:'battle:'+id});await assert.rejects(s.send(f.call(9),{key:'battle:9'}));assert.equal(new Set(f.state.broadcasts.map(keccak256)).size,8)});
test('two sponsor instances sharing the journal cannot allocate the same nonce',async t=>{const f=fixture(t),one=f.make(),two=f.make();t.after(()=>{one.close();two.close()});const result=await Promise.allSettled([one.send(f.call(1),{key:'battle:1'}),two.send(f.call(2),{key:'battle:2'})]);assert.equal(result.filter(r=>r.status==='fulfilled').length,2);assert.deepEqual(f.state.broadcasts.map(r=>parseTransaction(r).nonce),[10,11])});

test('confirmed receipts release pipeline capacity only after matching sender, target, nonce and calldata',async t=>{
 const f=fixture(t),s=f.make();t.after(()=>s.close());const hash=await s.send(f.call(1),{key:'battle:1'});const tx=parseTransaction(f.state.broadcasts[0]);
 f.state.receipts.set(hash,{status:'success',transactionHash:hash,blockNumber:97n,gasUsed:50000n,effectiveGasPrice:2n});f.state.latest=11;f.state.pending=11;await s.tick();assert.equal(s.getJob('battle:1').state,'confirmed');await s.send(f.call(2),{key:'battle:2'});assert.equal(parseTransaction(f.state.broadcasts.at(-1)).nonce,11);
 const second=s.getJob('battle:2').hash;f.state.receipts.set(second,{status:'success',transactionHash:'0x'+'9'.repeat(64),blockNumber:97n,gasUsed:1n,effectiveGasPrice:1n});await assert.rejects(s.tick(),/receipt mismatch/);assert.equal(s.getJob('battle:2').state,'signed');
});
test('pending worst-case gas costs are reserved before accepting more sponsored jobs',async t=>{
 const f=fixture(t),s=f.make();t.after(()=>s.close());f.state.balance=300000n;await s.send(f.call(1),{key:'battle:1'});await assert.rejects(s.send(f.call(2),{key:'battle:2'}),/budget/);assert.equal(f.state.broadcasts.length,1);
});
test('the interactive signer is distinct from the offline signer and never needs player custody',t=>{
 const f=fixture(t),fs=require('node:fs'),path=require('node:path'),{interactiveClients}=require('./settlement-sponsor'),{privateKeyToAccount}=require('viem/accounts');
 const pk='0x'+'34'.repeat(32),target=privateKeyToAccount(pk),file=path.join(f.dir,'interactive-key.json');fs.writeFileSync(file,JSON.stringify({pk}),{mode:0o600});const env={ASHENKIN_INTERACTIVE_KEY_FILE:file,ASHENKIN_INTERACTIVE_EXPECTED_ADDRESS:target.address,CHIMERA_SETTLEMENT_EXPECTED_ADDRESS:f.account.address};assert.equal(interactiveClients(env).account.address,target.address);assert.throws(()=>interactiveClients({...env,CHIMERA_SETTLEMENT_EXPECTED_ADDRESS:target.address}),/separate expected signer/);
});

test('the durable sponsor advertises idempotent job replay capability', t => {
 const f=fixture(t),s=f.make();t.after(()=>s.close());assert.equal(s.idempotent,true)
});

test('an underpriced settlement is replaced with the same nonce and calldata and survives restart',async t=>{
 const f=fixture(t),s=f.make();const first=await s.send(f.call(1),{key:'battle:1'});
 f.state.now+=61000;f.state.fee=20n;
 await s.tick();
 const newest=s.getJob('battle:1');assert.notEqual(newest.hash,first);
 const old=parseTransaction(f.state.broadcasts[0]),next=parseTransaction(f.state.broadcasts.at(-1));
 for(const k of ['nonce','to','data','value','gas','chainId'])assert.equal(next[k],old[k],k);
 assert.ok(next.maxFeePerGas>=20n);assert.ok(next.maxPriorityFeePerGas>old.maxPriorityFeePerGas);
 assert.ok(newest.replaces.includes(first));s.close();
 const restored=f.make();t.after(()=>restored.close());assert.equal(restored.getJob('battle:1').hash,newest.hash);
 assert.ok(restored.getJob('battle:1').replaces.includes(first));
});

test('fee replacements obey the hard cap, balance reserve and durable attempt limit',async t=>{
 for(const mode of ['cap','balance','limit']){
  const f=fixture(t),s=f.make();t.after(()=>s.close());
  await s.send(f.call(1),{key:'battle:1'});f.state.now+=61000;
  if(mode==='cap')f.state.fee=101n;
  if(mode==='balance')f.state.balance=1n;
  if(mode==='limit'){
   f.state.fee=10n;await s.tick();
   const bounded=createSettlementSponsor({}, {client:f.client,account:f.account,wallet:{},maxFee:100n},{...f.options,maxReplacements:1});
   t.after(()=>bounded.close());f.state.now+=61000;
   const before=f.state.broadcasts.length;await bounded.tick();
   assert.equal(new Set(f.state.broadcasts.map(keccak256)).size,2);assert.ok(f.state.broadcasts.length>before);continue;
  }
  await s.tick();assert.equal(new Set(f.state.broadcasts.map(keccak256)).size,1);
 }
});
test('a receipt for the original hash wins even after a replacement was signed',async t=>{
 const f=fixture(t),s=f.make();t.after(()=>s.close());const first=await s.send(f.call(1),{key:'battle:1'});
 f.state.now+=61000;f.state.fee=20n;await s.tick();assert.notEqual(s.getJob('battle:1').hash,first);
 f.state.receipts.set(first,{status:'success',transactionHash:first,blockNumber:97n,gasUsed:50000n,effectiveGasPrice:2n});
 f.state.latest=11;f.state.pending=11;await s.tick();
 assert.equal(s.getJob('battle:1').state,'confirmed');assert.equal(s.getJob('battle:1').hash,first);
});
test('a mined receipt awaiting confirmations never causes another signature',async t=>{
 const f=fixture(t),s=f.make();t.after(()=>s.close());const first=await s.send(f.call(1),{key:'battle:1'});
 f.state.now+=61000;f.state.fee=20n;
 f.state.receipts.set(first,{status:'success',transactionHash:first,blockNumber:100n,gasUsed:50000n,effectiveGasPrice:2n});
 await s.tick();assert.equal(f.state.broadcasts.length,1);assert.equal(s.getJob('battle:1').state,'signed');
});
test('only the mined-head nonce is replaced and changed chain identity refuses signing',async t=>{
 const f=fixture(t),s=f.make();t.after(()=>s.close());
 await s.send(f.call(1),{key:'battle:1'});await s.send(f.call(2),{key:'battle:2'});
 f.state.now+=61000;f.state.fee=20n;await s.tick();
 const unique=[...new Set(f.state.broadcasts)].map(parseTransaction);
 assert.deepEqual(unique.map(tx=>tx.nonce),[10,11,10]);
 f.state.now+=61000;f.client.getChainId=async()=>1;
 await assert.rejects(s.tick(),/chain mismatch/);assert.equal(new Set(f.state.broadcasts).size,3);
});
test('an ambiguous replacement broadcast survives restart without signing another variant',async t=>{
 const f=fixture(t),s=f.make();await s.send(f.call(1),{key:'battle:1'});
 f.state.now+=61000;f.state.fee=20n;f.state.loseAck=true;await s.tick();
 const latest=s.getJob('battle:1').hash,raw=f.state.broadcasts.at(-1);s.close();
 const restored=f.make();t.after(()=>restored.close());f.state.loseAck=false;await restored.tick();
 assert.equal(restored.getJob('battle:1').hash,latest);assert.equal(f.state.broadcasts.at(-1),raw);
});
test('the signed replacement is durable before network submission and accounts its increased maximum cost',async t=>{
 const f=fixture(t),s=f.make();t.after(()=>s.close());await s.send(f.call(1),{key:'battle:1'});
 const send=f.client.sendRawTransaction;
 f.client.sendRawTransaction=async x=>{
  assert.equal(s.getJob('battle:1').hash,keccak256(x.serializedTransaction));
  return send(x);
 };
 f.state.now+=61000;f.state.fee=20n;await s.tick();
 f.state.balance=2600000n;
 await assert.rejects(s.send(f.call(2),{key:'battle:2'}),/budget/);
});

test('legacy signed jobs are imported into version history and keep their old hash after a fee bump',async t=>{
 const f=fixture(t),s=f.make();const first=await s.send(f.call(1),{key:'legacy'});s.close();
 const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(f.options.journalFile);
 db.exec('DROP TABLE settlement_versions');db.close();
 const restored=f.make();t.after(()=>restored.close());assert.equal(restored.getJob('legacy').hash,first);
 f.state.now+=61000;f.state.fee=20n;await restored.tick();assert.ok(restored.getJob('legacy').replaces.includes(first));
});
