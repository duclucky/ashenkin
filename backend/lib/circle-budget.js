const {parseGwei,parseEther,isAddressEqual}=require('viem');
const TERMINAL=new Set(['COMPLETE','FAILED','CANCELLED','DENIED']);
const HASH=/^0x[0-9a-f]{64}$/i;
const CONFIRMATION_BLOCKS=2n;
function budgetWaiting(){return Object.assign(Error('Your wallet gas state is being verified. No new transaction has been signed.'),{status:429,code:'CIRCLE_GAS_RESERVED',notSubmitted:true,retryAfterSeconds:5})}
const sameHash=(a,b)=>typeof a==='string'&&typeof b==='string'&&HASH.test(a)&&a.toLowerCase()===b.toLowerCase();
function validBlock(block){return typeof block?.number==='bigint'&&block.number>=0n&&HASH.test(block.hash||'')}

async function gasSnapshot(chain,keeper){
 try{
  const block=await chain.getBlock({blockTag:'latest'});
  if(!validBlock(block))throw budgetWaiting();
  // A pending balance may already deduct some mempool transactions. Pin both
  // reads to a mined block, then reserve every still-outstanding Circle call.
  const [balance,nonce]=await Promise.all([
   chain.getBalance({address:keeper.address,blockNumber:block.number}),
   chain.getTransactionCount({address:keeper.address,blockNumber:block.number}),
  ]);
  if(typeof balance!=='bigint'||balance<0n||!Number.isSafeInteger(nonce)||nonce<0)throw budgetWaiting();
  return{blockNumber:block.number,blockHash:block.hash,balance,nonce};
 }catch{throw budgetWaiting()}
}
async function assertGasSnapshot(chain,snapshot){
 try{
  const block=await chain.getBlock({blockNumber:snapshot.blockNumber});
  if(!validBlock(block)||block.number!==snapshot.blockNumber||!sameHash(block.hash,snapshot.blockHash))throw budgetWaiting();
 }catch{throw budgetWaiting()}
}
async function minedAtSnapshot(chain,keeper,row,snapshot){
 if(!chain||!snapshot||!HASH.test(row.txHash||''))return false;
 try{
  const [receipt,tx]=await Promise.all([chain.getTransactionReceipt({hash:row.txHash}),chain.getTransaction({hash:row.txHash})]);
  if(!receipt||!tx||!sameHash(receipt.transactionHash,row.txHash)||!sameHash(tx.hash,row.txHash)||
   !isAddressEqual(receipt.from,keeper.address)||!isAddressEqual(tx.from,keeper.address)||Number(tx.chainId)!==11155111||
   !['success','reverted'].includes(receipt.status)||!Number.isSafeInteger(tx.nonce)||tx.nonce<0||tx.nonce>=snapshot.nonce||
   typeof receipt.blockNumber!=='bigint'||receipt.blockNumber<0n||receipt.blockNumber+CONFIRMATION_BLOCKS>snapshot.blockNumber||
   tx.blockNumber!==receipt.blockNumber||!sameHash(tx.blockHash,receipt.blockHash))return false;
  if(row.contractAddress&&!isAddressEqual(tx.to,row.contractAddress))return false;
  if(row.callData&&String(tx.input).toLowerCase()!==row.callData.toLowerCase())return false;
  const block=await chain.getBlock({blockNumber:receipt.blockNumber});
  if(!validBlock(block)||block.number!==receipt.blockNumber||!sameHash(block.hash,receipt.blockHash))return false;
  return{hash:row.txHash,minedBlock:String(receipt.blockNumber),balanceBlock:String(snapshot.blockNumber),nonce:tx.nonce};
 }catch{return false}
}
async function reservedCircleGas(client,keeper,{chain,snapshot,onMined=()=>{}}={}){
 let reserved=0n,pageAfter;const cursors=new Set(),ids=new Set();
 for(let page=0;page<20;page++){
  const response=await client.listTransactions({walletIds:[keeper.circle_id],pageSize:50,...(pageAfter?{pageAfter}:{})});
  const transactions=response.data?.transactions;if(!Array.isArray(transactions))throw budgetWaiting();
  for(let tx of transactions){
   if(tx.walletId!==keeper.circle_id||tx.blockchain!=='ETH-SEPOLIA'||tx.transactionType==='INBOUND'||TERMINAL.has(tx.state))continue;
   if(tx.sourceAddress&&!isAddressEqual(tx.sourceAddress,keeper.address))continue;
   if(typeof tx.id!=='string')throw budgetWaiting();if(ids.has(tx.id))continue;ids.add(tx.id);
   // Summary responses can omit both fees and the broadcast hash. Verify the
   // detail identity before using either its fee or its chain receipt.
   if(!tx.estimatedFee||(chain&&!HASH.test(tx.txHash||''))){
    const expectedId=tx.id;
    try{tx=(await client.getTransaction({id:expectedId})).data?.transaction}catch{throw budgetWaiting()}
    if(!tx||tx.id!==expectedId||tx.walletId!==keeper.circle_id||tx.blockchain!=='ETH-SEPOLIA'||(tx.sourceAddress&&!isAddressEqual(tx.sourceAddress,keeper.address)))throw budgetWaiting();
    if(TERMINAL.has(tx.state)||tx.transactionType==='INBOUND')continue;
   }
   const mined=await minedAtSnapshot(chain,keeper,tx,snapshot);
   if(mined){onMined({circleId:tx.id,circleState:tx.state,...mined});continue}
   const fee=tx.estimatedFee;let cost;
   try{
    if(fee&&/^\d+$/.test(fee.gasLimit)&&/^(?:\d+)(?:\.\d+)?$/.test(fee.maxFee))cost=BigInt(fee.gasLimit)*parseGwei(fee.maxFee);
    else if(fee&&/^(?:\d+)(?:\.\d+)?$/.test(fee.networkFee))cost=parseEther(fee.networkFee);
   }catch{throw budgetWaiting()}
   if(cost==null||cost<=0n)throw budgetWaiting();reserved+=cost;
  }
  const next=response.data.nextPageAfter||(transactions.length===50?transactions.at(-1)?.id:undefined);
  if(!next)return reserved;if(cursors.has(next))throw budgetWaiting();cursors.add(next);pageAfter=next;
 }
 throw budgetWaiting();
}
async function circleGasBudget(client,chain,keeper,onMined){
 const snapshot=await gasSnapshot(chain,keeper);
 const reserved=await reservedCircleGas(client,keeper,{chain,snapshot,onMined});
 return{snapshot,reserved,balance:snapshot.balance};
}
module.exports={reservedCircleGas,budgetWaiting,circleGasBudget,assertGasSnapshot};
