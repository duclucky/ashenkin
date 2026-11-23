import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";

const randomEvents = new ethers.Interface([
  "event FheRand(address indexed caller,uint8 randType,bytes16 seed,bytes32 result)",
]);

describe("Wild plan entropy and privacy", function () {
  this.timeout(600_000);

  async function setup() {
    const [, hunter, outsider] = await ethers.getSigners();
    const token = await ethers.deployContract("ConfidentialTokenMock");
    const lab = await ethers.deployContract("ChimeraLab", [await token.getAddress()]);
    const col = await ethers.deployContract("ChimeraColosseum", [await lab.getAddress(), await token.getAddress()]);
    await (await lab.setArena(await col.getAddress())).wait();
    await (await lab.connect(hunter).hatchGenesis()).wait();
    const colAddress = await col.getAddress();
    const start = async () => {
      const input = await fhevm.createEncryptedInput(colAddress, hunter.address).add8(36).encrypt();
      const tx = await col.connect(hunter).explore(1, input.handles[0], input.inputProof);
      return (await tx.wait())!;
    };
    return { hunter, outsider, lab, col, colAddress, start };
  }

  it("uses independent wide encrypted entropy for every wild move and preserves proof settlement", async function () {
    if (!fhevm.isMock) this.skip();
    const f = await setup();
    const receipt = await f.start();
    const random = receipt.logs.flatMap((log) => {
      try {
        const event = randomEvents.parseLog(log);
        return event && event.args.caller.toLowerCase() === f.colAddress.toLowerCase() ? [event] : [];
      } catch {
        return [];
      }
    });
    const hcu = fhevm.computeTransactionHCU(receipt);
    console.log(
      JSON.stringify({
        path: "explore",
        gas: String(receipt.gasUsed),
        globalHCU: hcu.globalHCU,
        maxHCUDepth: hcu.maxHCUDepth,
        entropyTypes: random.map((e) => Number(e.args.randType)),
      }),
    );
    expect(hcu.globalHCU).to.be.lte(20_000_000);
    expect(hcu.maxHCUDepth).to.be.lte(5_000_000);
    expect(random).to.have.length(3);
    // At least 64 bits before reducing modulo 3 bounds each probability gap
    // by 2^-64, rather than the visible 1/256 gap of an 8-bit sample.
    expect(
      random.every((e) =>
        [FhevmType.euint64, FhevmType.euint128, FhevmType.euint256].includes(Number(e.args.randType)),
      ),
    ).to.eq(true);
    expect(new Set(random.map((e) => e.args.result)).size).to.eq(3);
    const entropy: bigint[] = [];
    for (const event of random)
      entropy.push(await fhevm.debugger.decryptEuint(Number(event.args.randType), event.args.result));
    const handle = await f.col.wildPlanHandle(1);
    const plan = await fhevm.userDecryptEuint(FhevmType.euint8, handle, f.colAddress, f.hunter);
    const moves = [0n, 2n, 4n].map((shift) => (plan >> shift) & 3n);
    expect(moves).to.deep.eq(entropy.map((value) => value % 3n));
    expect(moves.every((move) => move >= 0n && move <= 2n)).to.eq(true);
    expect(plan >> 6n).to.eq(0n);
    await expect(fhevm.userDecryptEuint(FhevmType.euint8, handle, f.colAddress, f.outsider)).to.be.rejected;
    const [, handles] = await f.col.getBattle(1);
    const proof = await fhevm.publicDecrypt([...handles]);
    await (await f.col.settle(1, proof.abiEncodedClearValues, proof.decryptionProof)).wait();
    const [battle] = await f.col.getBattle(1);
    const rounds = handles.map((h) => Boolean(proof.clearValues[h as `0x${string}`]));
    expect(battle.status).to.eq(2n);
    expect(battle.challengerWon).to.eq(rounds.filter(Boolean).length >= 2);
    expect(await f.lab.ownerOf(battle.opponentId)).to.eq(battle.challengerWon ? f.hunter.address : f.colAddress);
    await expect(f.col.settle(1, proof.abiEncodedClearValues, proof.decryptionProof)).to.be.revertedWithCustomError(
      f.col,
      "NotPending",
    );
  });
});
