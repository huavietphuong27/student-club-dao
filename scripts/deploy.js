const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("hardhat");

const units = (amount) => ethers.parseUnits(String(amount), 18);

async function main() {
  const [chair, partner, member, supplier] = await ethers.getSigners();
  const Token = await ethers.getContractFactory("ClubGovernanceToken");
  const token = await Token.deploy(units(1000));
  await token.waitForDeployment();

  const DAO = await ethers.getContractFactory("StudentClubDAO");
  const dao = await DAO.deploy(await token.getAddress(), 10, 2000);
  await dao.waitForDeployment();

  await (await token.transfer(partner.address, units(100))).wait();
  await (await token.transfer(member.address, units(150))).wait();
  await (await token.transfer(await dao.getAddress(), units(50))).wait();

  const chain = await ethers.provider.getNetwork();
  const deployment = {
    network: "Ganache Local",
    chainId: Number(chain.chainId),
    rpcUrl: process.env.GANACHE_RPC_URL || "http://127.0.0.1:7545",
    compiler: "0.8.34",
    evmVersion: "paris",
    optimizer: { enabled: true, runs: 200 },
    deployedAtBlock: await ethers.provider.getBlockNumber(),
    contracts: {
      ClubGovernanceToken: await token.getAddress(),
      StudentClubDAO: await dao.getAddress()
    },
    accounts: {
      chair: chair.address,
      partner: partner.address,
      member: member.address,
      supplier: supplier.address
    },
    parameters: {
      initialSupply: units(1000).toString(),
      votingPeriodBlocks: 10,
      quorumBasisPoints: 2000,
      quorumPercent: 20
    }
  };

  const root = path.resolve(__dirname, "..");
  for (const file of ["deployments/ganache.json", "frontend/public/deployment.json"]) {
    const outputPath = path.join(root, file);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, `${JSON.stringify(deployment, null, 2)}\n`);
  }

  console.log("Ganache deployment complete");
  console.log(JSON.stringify(deployment, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
