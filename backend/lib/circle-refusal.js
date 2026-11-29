const {parseGwei}=require('viem');
const {gameCall}=require('./keeper-chain');

// Only an explicit terminal provider refusal with no broadcast identity is a
// candidate. An empty/unknown fee or unavailable chain never grants retry rights.
async function nativeGasRefusal(chain,keeper,tx){
 if(tx.state!=='FAILED'||tx.txHash||tx.errorReason!=='INSUFFICIENT_NATIVE_TOKEN')return{};
 try{
  const call=gameCall(keeper.address,tx.contractAddress,tx.callData);
  const fee=tx.estimatedFee;
  if(!fee||!/^\d+$/.test(fee.gasLimit)||!/^(?:\d+)(?:\.\d+)?$/.test(fee.maxFee))return{};
  const required=BigInt(fee.gasLimit)*parseGwei(fee.maxFee);
  if(required<=0n)return{};
  const [balance,latest,pending]=await Promise.all([
   chain.getBalance({address:keeper.address,blockTag:'latest'}),
   chain.getTransactionCount({address:keeper.address,blockTag:'latest'}),
   chain.getTransactionCount({address:keeper.address,blockTag:'pending'}),
  ]);
  if(typeof balance!=='bigint'||balance<0n||!Number.isSafeInteger(latest)||latest<0||pending!==latest)return{};
  await chain.call({account:keeper.address,to:call.address,data:call.data,blockTag:'latest'});
  return balance<required
   ?{notSubmitted:true,code:'GAS_BALANCE_LOW'}
   :{notSubmitted:true,code:'CIRCLE_GAS_RESERVED',retryable:true,retryAfterSeconds:30};
 }catch{return{}}
}
module.exports={nativeGasRefusal};
