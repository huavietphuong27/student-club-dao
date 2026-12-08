const fs = require("node:fs");
const path = require("node:path");
const { ethers, network } = require("hardhat");

const units = (amount) => ethers.parseUnits(String(amount), 18);

async function measured(label, txPromise) {
  const tx = await txPromise;
  const receipt = await tx.wait();
  return { label, gasUsed: receipt.gasUsed.toString(), blockNumber: receipt.blockNumber };
}

async function main() {
  const [chair, partner, member, supplier] = await ethers.getSigners();
  const measurements = [];

  const Token = await ethers.getContractFactory("ClubGovernanceToken");
  const token = await Token.deploy(units(1000));
  const tokenDeployment = await token.deploymentTransaction().wait();
  measurements.push({ label: "ClubGovernanceToken deployment", gasUsed: tokenDeployment.gasUsed.toString() });
  await token.waitForDeployment();

  const DAO = await ethers.getContractFactory("StudentClubDAO");
  const dao = await DAO.deploy(await token.getAddress(), 10, 2000);
  const daoDeployment = await dao.deploymentTransaction().wait();
  measurements.push({ label: "StudentClubDAO deployment", gasUsed: daoDeployment.gasUsed.toString() });
  await dao.waitForDeployment();

  measurements.push(await measured("SCG transfer", token.transfer(partner.address, units(100))));
  await (await token.transfer(member.address, units(150))).wait();
  await (await token.transfer(await dao.getAddress(), units(50))).wait();
  measurements.push(await measured("TreasuryDeposit (1 ETH)", chair.sendTransaction({
    to: await dao.getAddress(), value: ethers.parseEther("1")
  })));

  const callData = token.interface.encodeFunctionData("transfer", [supplier.address, units(50)]);
  measurements.push(await measured("createProposal", dao.createProposal(
    "Gas-report proposal: release 50 SCG", await token.getAddress(), 0, callData
  )));
  const proposalId = await dao.proposalCount();
  measurements.push(await measured("castVote (100 SCG voter)", dao.connect(partner).castVote(proposalId, true)));
  await (await dao.connect(member).castVote(proposalId, true)).wait();

  const proposal = await dao.getProposal(proposalId);
  let blockNumber = await ethers.provider.getBlockNumber();
  while (blockNumber <= Number(proposal.deadline)) {
    await ethers.provider.send("evm_mine", []);
    blockNumber = await ethers.provider.getBlockNumber();
  }
  measurements.push(await measured("executeProposal", dao.executeProposal(proposalId)));

  const report = {
    measuredOn: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    compiler: require("solc").version(),
    optimizer: { enabled: true, runs: 200 },
    evmVersion: "paris",
    units: "gas",
    measurements
  };
  const outputPath = path.resolve(__dirname, "../reports/gas-analysis.json");
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.table(measurements.map(({ label, gasUsed }) => ({ function: label, gas: gasUsed })));
  console.log(`Saved ${path.relative(process.cwd(), outputPath)}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
