const assert = require("node:assert/strict");
const { ethers } = require("hardhat");
const deployment = require("../deployments/ganache.json");

async function main() {
  const provider = ethers.provider;
  const network = await provider.getNetwork();
  assert.equal(Number(network.chainId), deployment.chainId, "Ganache chain ID mismatch");
  const { ClubGovernanceToken: tokenAddress, StudentClubDAO: daoAddress } = deployment.contracts;
  const token = await ethers.getContractAt("ClubGovernanceToken", tokenAddress);
  const dao = await ethers.getContractAt("StudentClubDAO", daoAddress);
  const { supplier } = deployment.accounts;
  assert.equal(await dao.governanceToken(), tokenAddress, "DAO is linked to a different token");
  assert.equal(await token.totalSupply(), BigInt(deployment.parameters.initialSupply));
  assert.equal(await dao.quorumBps(), BigInt(deployment.parameters.quorumBasisPoints));
  assert.equal(await dao.votingPeriod(), BigInt(deployment.parameters.votingPeriodBlocks));

  const events = await dao.queryFilter(dao.filters.ProposalExecuted(), deployment.deployedAtBlock);
  const executions = [];
  for (const event of events) {
    const { proposalId, target, value } = event.args;
    const [proposal, receipt] = await Promise.all([dao.getProposal(proposalId), event.getTransactionReceipt()]);
    assert.equal(await dao.state(proposalId), "Executed");
    assert.equal(receipt.status, 1);
    assert.equal(target, proposal.target);
    assert.equal(value, proposal.value);
    assert.ok(BigInt(receipt.blockNumber) > proposal.deadline);

    const beforeBlock = receipt.blockNumber - 1;
    const afterBlock = receipt.blockNumber;
    let transfer;
    if (target === tokenAddress && proposal.callData.startsWith(token.interface.getFunction("transfer").selector)) {
      const [recipient, amount] = token.interface.decodeFunctionData("transfer", proposal.callData);
      const transfers = await token.queryFilter(token.filters.Transfer(daoAddress, recipient), afterBlock, afterBlock);
      assert.ok(transfers.some((entry) => entry.transactionHash === receipt.hash && entry.args.value === amount));
      transfer = { asset: "SCG", recipient, amount: ethers.formatUnits(amount, 18) };
    } else if (value > 0n && proposal.callData === "0x") {
      const [before, after, transaction, targetCode] = await Promise.all([
        provider.getBalance(target, beforeBlock), provider.getBalance(target, afterBlock),
        event.getTransaction(), provider.getCode(target, beforeBlock)
      ]);
      const gain = after - before;
      const expectsExactGain = targetCode === "0x" && transaction.from !== target &&
        (await provider.getBlock(afterBlock)).transactions.length === 1;
      if (expectsExactGain) assert.equal(gain, value);
      transfer = { asset: "ETH", recipient: target, amount: ethers.formatEther(value), recipientBlockBalanceChange: ethers.formatEther(gain) };
    }
    executions.push({
      proposalId: String(proposalId),
      deadline: String(proposal.deadline),
      votesForScg: ethers.formatUnits(proposal.votesFor, 18),
      votesAgainstScg: ethers.formatUnits(proposal.votesAgainst, 18),
      block: afterBlock,
      transactionHash: receipt.hash,
      gasUsed: Number(receipt.gasUsed),
      transfer
    });
  }

  if (deployment.demo?.executed) assert.ok(executions.some((x) => x.proposalId === deployment.demo.proposalId));
  console.log(JSON.stringify({
    chainId: Number(network.chainId),
    block: await provider.getBlockNumber(),
    contracts: deployment.contracts,
    proposalCount: String(await dao.proposalCount()),
    treasuryScg: ethers.formatUnits(await token.balanceOf(daoAddress), 18),
    treasuryEth: ethers.formatEther(await provider.getBalance(daoAddress)),
    supplierScg: ethers.formatUnits(await token.balanceOf(supplier), 18),
    executions
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
