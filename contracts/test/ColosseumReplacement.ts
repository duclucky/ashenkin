import {expect} from 'chai';
import {ethers,fhevm} from 'hardhat';
describe('Colosseum replacement with archived pending battles',function(){
 this.timeout(600000);
 it('keeps the NFT collection and lets an old pending fight settle after new hunts are enabled',async function(){
  if(!fhevm.isMock)this.skip();
  const [,alice]=await ethers.getSigners();
  const token=await ethers.deployContract('ConfidentialTokenMock');
  const lab=await ethers.deployContract('ChimeraLab',[await token.getAddress()]);
  const old=await ethers.deployContract('ChimeraColosseum',[await lab.getAddress(),await token.getAddress()]);
  const fresh=await ethers.deployContract('ChimeraColosseum',[await lab.getAddress(),await token.getAddress()]);
  await(await lab.setArena(await old.getAddress())).wait();await(await lab.connect(alice).hatchGenesis()).wait();
  const start=async(col:any)=>{const input=await fhevm.createEncryptedInput(await col.getAddress(),alice.address).add8(36).encrypt();await(await col.connect(alice).explore(1,input.handles[0],input.inputProof)).wait()};
  await start(old);const [before]=await old.getBattle(1);expect(before.status).to.eq(1n);
  await(await lab.setCombat(await old.getAddress(),true)).wait();await(await lab.setArena(await fresh.getAddress())).wait();
  await start(fresh);expect((await fresh.getBattle(1))[0].status).to.eq(1n);
  expect((await old.getBattle(1))[0].status).to.eq(1n);expect(await lab.ownerOf(1)).to.eq(alice.address);
  for(const col of [old,fresh]){const [,handles]=await col.getBattle(1);const proof=await fhevm.publicDecrypt([...handles]);await(await col.settle(1,proof.abiEncodedClearValues,proof.decryptionProof)).wait();const[b]=await col.getBattle(1);expect(b.status).to.eq(2n);expect(await lab.ownerOf(b.opponentId)).to.eq(b.challengerWon?alice.address:await col.getAddress())}
  expect(await lab.arena()).to.eq(await fresh.getAddress());expect(await lab.ownerOf(1)).to.eq(alice.address);
 });
});
