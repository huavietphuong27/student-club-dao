const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("hardhat");

const units = (amount) => ethers.parseUnits(String(amount), 18);

async function main() {
  const [chair, partner, member, supplier] = await ethers.getSigners();
  const root = path.resolve(__dirname, "..");
  const deploymentPath = path.join(root, "deployments/ganache.json");
  if (!fs.existsSync(deploymentPath)) {
    throw new Error("Run npm run deploy:ganache before npm run demo:ganache.");
  }
  const deployment = JSON.parse(fs.readFileSync(deploymentPath, "utf8"));
  const token = await ethers.getContractAt("ClubGovernanceToken", deployment.contracts.ClubGovernanceToken);
  const dao = await ethers.getContractAt("StudentClubDAO", deployment.contracts.StudentClubDAO);

  if ((await dao.proposalCount()) !== 0n) {
    throw new Error("This DAO already has proposals. Deploy a fresh Ganache instance or use the existing proposal view in the web app.");
  }

  const callData = token.interface.encodeFunctionData("transfer", [supplier.address, units(50)]);
  const description = "Release 50 SCG from the club treasury to the event supplier";
  await (await dao.connect(chair).createProposal(description, await token.getAddress(), 0, callData)).wait();
  const proposalId = await dao.proposalCount();
  await (await dao.connect(partner).castVote(proposalId, true)).wait();
  await (await dao.connect(member).castVote(proposalId, true)).wait();

  const proposal = await dao.getProposal(proposalId);
  let blockNumber = await ethers.provider.getBlockNumber();
  while (blockNumber <= Number(proposal.deadline)) {
    await ethers.provider.send("evm_mine", []);
    blockNumber = await ethers.provider.getBlockNumber();
  }

  const executeTx = await dao.executeProposal(proposalId);
  const executeReceipt = await executeTx.wait();
  const result = {
    proposalId: proposalId.toString(),
    votesFor: ethers.formatUnits(proposal.votesFor, 18),
    deadline: proposal.deadline.toString(),
    executedAtBlock: executeReceipt.blockNumber,
    executed: (await dao.getProposal(proposalId)).executed,
    supplierScg: ethers.formatUnits(await token.balanceOf(supplier.address), 18),
    daoScg: ethers.formatUnits(await token.balanceOf(await dao.getAddress()), 18),
    executeGasUsed: executeReceipt.gasUsed.toString()
  };

  deployment.demo = result;
  for (const file of ["deployments/ganache.json", "frontend/public/deployment.json"]) {
    fs.writeFileSync(path.join(root, file), `${JSON.stringify(deployment, null, 2)}\n`);
  }

  console.log("Ganache demo completed");
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
