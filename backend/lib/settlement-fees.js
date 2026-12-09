const bump=value=>(value*9n+7n)/8n;
function settlementFees(quote,{previous,minPriorityFee=1000000n,maxFee}){
 if(typeof quote.maxFeePerGas!=='bigint'||quote.maxFeePerGas<=0n||typeof quote.maxPriorityFeePerGas!=='bigint'||quote.maxPriorityFeePerGas<0n)throw Error('Invalid sponsor fee quote');
 let tip=quote.maxPriorityFeePerGas>minPriorityFee?quote.maxPriorityFeePerGas:minPriorityFee;
 let fee=quote.maxFeePerGas+tip-quote.maxPriorityFeePerGas;
 if(previous){
  tip=tip>bump(previous.maxPriorityFeePerGas)?tip:bump(previous.maxPriorityFeePerGas);
  const old=bump(previous.maxFeePerGas);
  fee=fee>old?fee:old;
 }
 // Keep room for base fee after adding the replacement priority floor.
 const base=quote.maxFeePerGas-quote.maxPriorityFeePerGas;
 fee=fee>base+tip?fee:base+tip;
 if(fee<tip)fee=tip;
 if(fee>maxFee||tip>maxFee)throw Error('The settlement is outside the sponsor fee cap.');
 return{maxFeePerGas:fee,maxPriorityFeePerGas:tip};
}
module.exports={settlementFees};
