const { encodeFunctionData, keccak256, isAddressEqual, parseTransaction, recoverTransactionAddress } = require('viem')
const { settlementFees } = require('./settlement-fees')
const { sponsorLane, SponsorBusyError } = require('./sponsor-lane')
const { settlementJournal } = require('./settlement-journal')
function settlementPipeline({ account, client, maxFee, file, maxPending = 8, now = Date.now, replacementAfterMs = 90000, minPriorityFee = 1000000n, maxReplacements = 20, log = entry => console.info(JSON.stringify(entry)) }) {
  const chainId=client.chain?.id||11155111
  if (!Number.isInteger(maxPending) || maxPending < 1 || maxPending > 16) throw Error('Invalid sponsor pipeline capacity')
  if(!Number.isSafeInteger(replacementAfterMs)||replacementAfterMs<10000||!Number.isInteger(maxReplacements)||maxReplacements<1||maxReplacements>50||typeof minPriorityFee!=='bigint'||minPriorityFee<=0n)throw Error('Invalid sponsor replacement policy')
  const journal = settlementJournal(file)
  async function broadcast(row) {
    if (!row.raw || keccak256(row.raw) !== row.hash) throw Error('Invalid persisted settlement signature')
    try {
      const hash = await client.sendRawTransaction({ serializedTransaction: row.raw })
      if (hash !== row.hash) throw Error('Unexpected settlement broadcast hash')
    } catch {
      // The signed hash is already durable. A timeout cannot authorize another
      // signature or nonce. The background worker resends only these same bytes.
      log({event:'settlement-broadcast-reconciling',hash:row.hash,nonce:row.nonce})
    }
    return row.hash
  }
  async function reconcile(row) {
    for(const version of journal.versions(row.job).reverse()){
      let receipt
      try { receipt=await client.getTransactionReceipt({hash:version.hash}) }
      catch(error){if(error.name==='TransactionReceiptNotFoundError')continue;throw error}
      if((await client.getBlockNumber({cacheTime:0}))<receipt.blockNumber+2n)return 'confirming'
      const tx=await client.getTransaction({hash:version.hash})
      if(receipt.transactionHash!==version.hash||!tx.to||!isAddressEqual(tx.to,row.destination)||
        !isAddressEqual(tx.from,row.signer)||tx.nonce!==row.nonce||tx.input!==row.data||tx.value!==0n||Number(tx.chainId)!==chainId){
        throw Error('Settlement journal receipt mismatch')
      }
      journal.finish(row.job,receipt)
      log({event:'settlement-pipeline-confirmed',hash:version.hash,nonce:row.nonce,failed:receipt.status!=='success'})
      return 'finished'
    }
    return false
  }
  async function replacePending(row,owner) {
    const versions=journal.versions(row.job),last=versions.at(-1)
    if(!last||now()-last.created<replacementAfterMs)return row
    const [latest,chain]=await Promise.all([client.getTransactionCount({address:account.address,blockTag:'latest'}),client.getChainId()])
    // Only the oldest unmined nonce can unblock the queue. A consumed unknown
    // nonce remains reserved for reconciliation, never assigned to another job.
    if(chain!==chainId)throw Error('Settlement chain mismatch')
    if(latest!==row.nonce)return row
    if(versions.length-1>=maxReplacements){log({event:'settlement-fee-bump-paused',nonce:row.nonce,reason:'replacement-limit'});return row}
    if(!row.raw||keccak256(row.raw)!==row.hash)throw Error('Invalid persisted settlement signature')
    const old=parseTransaction(row.raw)
    if(Number(old.chainId)!==chainId||old.type!=='eip1559'||old.nonce!==row.nonce||!isAddressEqual(old.to,row.destination)||old.data!==row.data||(old.value??0n)!==0n||
      !isAddressEqual(await recoverTransactionAddress({serializedTransaction:row.raw}),account.address))throw Error('Settlement signature identity mismatch')
    const quote=await client.estimateFeesPerGas()
    let fees
    try{fees=settlementFees(quote,{previous:old,minPriorityFee,maxFee})}
    catch(e){log({event:'settlement-fee-bump-paused',nonce:row.nonce,reason:'fee-cap'});return row}
    const cost=old.gas*fees.maxFeePerGas
    const balance=await client.getBalance({address:account.address,blockTag:'latest'})
    const reserved=journal.active(account.address).filter(r=>r.job!==row.job).reduce((sum,r)=>sum+BigInt(r.max_cost),0n)
    if(cost+reserved>balance){log({event:'settlement-fee-bump-paused',nonce:row.nonce,reason:'balance'});return row}
    // A transaction may mine while fees were fetched. Check every known hash
    // again and require the mined nonce to remain unchanged before signing.
    if(await reconcile(row))return journal.get(row.job)
    if(await client.getTransactionCount({address:account.address,blockTag:'latest'})!==row.nonce)return row
    if(!journal.owns(account.address,owner))throw Error('Settlement signer lease expired')
    const raw=await account.signTransaction({chainId,type:'eip1559',to:row.destination,data:row.data,value:0n,nonce:row.nonce,gas:old.gas,...fees})
    const next={...row,raw,hash:keccak256(raw),maxCost:cost,at:now()}
    if(!journal.owns(account.address,owner))throw Error('Settlement signer lease expired')
    journal.replace(next,row.hash)
    log({event:'settlement-fee-replaced',nonce:row.nonce,previousHash:row.hash,hash:next.hash,maxFeeWei:String(fees.maxFeePerGas),priorityFeeWei:String(fees.maxPriorityFeePerGas),attempt:versions.length})
    return journal.get(row.job)
  }
  async function tick() {
    return sponsorLane(account.address,async()=>{
      const owner=journal.acquire(account.address)
      if(!owner)return
      try {
        for(const row of journal.active(account.address)){
          if(await reconcile(row))continue
          const next=await replacePending(row,owner)
          if(next.state==='signed')await broadcast(next)
        }
      }
      finally { journal.release(account.address,owner) }
    })
  }
  return {
    getJob(key) {
      const row=journal.get(key)
      if(!row)return null
      if(!isAddressEqual(row.signer,account.address))throw Error('Settlement signer mismatch')
      const versions=journal.versions(key)
      return {hash:row.hash,state:row.state,...(versions.length>1?{replaces:versions.filter(v=>v.hash!==row.hash).map(v=>v.hash),signer:row.signer,nonce:row.nonce,calldataHash:keccak256(row.data)}:{})}
    },
    async send(call,{key}={}) {
      if(typeof key!=='string'||!key.length||key.length>2048)throw Error('A stable settlement job key is required')
      const data=encodeFunctionData({abi:call.abi,functionName:call.functionName,args:call.args})
      return sponsorLane(account.address,async()=>{
        const owner=journal.acquire(account.address)
        if(!owner)throw new SponsorBusyError()
        try {
          const known=journal.get(key)
          if(known){
            if(!isAddressEqual(known.signer,account.address)||!isAddressEqual(known.destination,call.address)||known.data!==data)throw Error('Settlement job calldata mismatch')
            if(known.state==='reverted')throw Error('Settlement transaction reverted')
            return known.state==='signed'?broadcast(known):known.hash
          }
          for(const row of journal.active(account.address))await reconcile(row)
          const active=journal.active(account.address)
          if(active.length>=maxPending)throw new SponsorBusyError()
          if(await client.getChainId()!==chainId)throw Error('Settlement chain mismatch')
          const input={...call,account:account.address}
          const [latest,pending,fees,balance,estimate]=await Promise.all([
            client.getTransactionCount({address:account.address,blockTag:'latest'}),
            client.getTransactionCount({address:account.address,blockTag:'pending'}),
            client.estimateFeesPerGas(),client.getBalance({address:account.address,blockTag:'latest'}),
            client.estimateContractGas(input),client.simulateContract(input),
          ])
          const nonce=Math.max(latest,...active.map(row=>row.nonce+1))
          // Every nonce between the mined head and our new nonce must be ours.
          if(pending>nonce||nonce-latest>maxPending||Array.from({length:nonce-latest},(_,i)=>latest+i).some(n=>!active.some(row=>row.nonce===n)))throw new SponsorBusyError()
          const chosenFees=settlementFees(fees,{minPriorityFee,maxFee})
          const gas=estimate*12n/10n,cost=gas*chosenFees.maxFeePerGas,reserved=active.reduce((sum,row)=>sum+BigInt(row.max_cost),0n)
          if(gas>9000000n||fees.maxFeePerGas>maxFee||cost+reserved>balance)throw Error('The settlement is outside the sponsor budget.')
          if(!journal.owns(account.address,owner))throw Error('Settlement signer lease expired')
          const raw=await account.signTransaction({chainId,type:'eip1559',to:call.address,data,value:0n,nonce,gas,...chosenFees})
          const row={job:key,signer:account.address,nonce,destination:call.address,data,raw,hash:keccak256(raw),maxCost:cost,at:now()}
          if(!journal.owns(account.address,owner))throw Error('Settlement signer lease expired')
          journal.save(row)
          log({event:'settlement-pipeline-signed',hash:row.hash,nonce})
          return broadcast(row)
        } finally { journal.release(account.address,owner) }
      })
    },
    tick,
    close:()=>journal.close(),
  }
}
module.exports={settlementPipeline}
