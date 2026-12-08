const { expect } = require("chai");
const { ethers } = require("hardhat");

const units = (amount) => ethers.parseUnits(String(amount), 18);

async function deploySystem() {
  const [chair, partner, member, outsider, supplier] = await ethers.getSigners();
  const Token = await ethers.getContractFactory("ClubGovernanceToken");
  const token = await Token.deploy(units(1000));
  await token.waitForDeployment();

  const DAO = await ethers.getContractFactory("StudentClubDAO");
  const dao = await DAO.deploy(await token.getAddress(), 10, 2000);
  await dao.waitForDeployment();

  await (await token.transfer(partner.address, units(100))).wait();
  await (await token.transfer(member.address, units(150))).wait();
  await (await token.transfer(await dao.getAddress(), units(50))).wait();
  return { chair, partner, member, outsider, supplier, token, dao };
}

async function createTokenTransfer({ dao, token, proposer, supplier, amount = 50n }) {
  const callData = token.interface.encodeFunctionData("transfer", [supplier.address, units(amount)]);
  const tx = await dao.connect(proposer).createProposal(
    "Release SCG treasury funds to supplier",
    await token.getAddress(),
    0,
    callData
  );
  await tx.wait();
  return Number(await dao.proposalCount());
}

async function minePast(deadline) {
  let current = await ethers.provider.getBlockNumber();
  while (current <= Number(deadline)) {
    await ethers.provider.send("evm_mine", []);
    current = await ethers.provider.getBlockNumber();
  }
}

describe("ClubGovernanceToken", function () {
  it("mints a fixed supply and emits the ERC-20 Transfer event", async function () {
    const [chair] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("ClubGovernanceToken");
    const token = await Token.deploy(units(1000));
    await token.waitForDeployment();

    expect(await token.totalSupply()).to.equal(units(1000));
    expect(await token.balanceOf(chair.address)).to.equal(units(1000));
    const receipt = await token.deploymentTransaction().wait();
    const mintEvent = receipt.logs
      .map((log) => {
        try { return token.interface.parseLog(log); } catch { return null; }
      })
      .find((event) => event && event.name === "Transfer");
    expect(mintEvent.args.from).to.equal(ethers.ZeroAddress);
    expect(mintEvent.args.to).to.equal(chair.address);
  });

  it("rejects transfers to the zero address", async function () {
    const { token } = await deploySystem();
    await expect(token.transfer(ethers.ZeroAddress, units(1)))
      .to.be.revertedWith("Token: transfer to zero address");
  });

  it("requires an allowance for transferFrom", async function () {
    const { chair, member, outsider, token } = await deploySystem();
    await expect(token.connect(outsider).transferFrom(chair.address, member.address, units(1)))
      .to.be.revertedWith("Token: allowance too low");
  });
});

describe("StudentClubDAO", function () {
  it("creates a proposal, snapshots voting power and emits ProposalCreated", async function () {
    const { partner, supplier, token, dao } = await deploySystem();
    const callData = token.interface.encodeFunctionData("transfer", [supplier.address, units(50)]);
    const tx = await dao.connect(partner).createProposal("Fund supplier", await token.getAddress(), 0, callData);
    const receipt = await tx.wait();
    const proposalId = await dao.proposalCount();
    const proposal = await dao.getProposal(proposalId);

    expect(proposal.proposer).to.equal(partner.address);
    expect(proposal.snapshotBlock).to.equal(BigInt(receipt.blockNumber - 1));
    expect(proposal.deadline).to.equal(BigInt(receipt.blockNumber + 10));
    await expect(tx).to.emit(dao, "ProposalCreated").withArgs(
      proposalId, partner.address, await token.getAddress(), 0,
      proposal.snapshotBlock, proposal.deadline, "Fund supplier"
    );
  });

  it("blocks proposal creation by an address without governance tokens", async function () {
    const { outsider, token, dao } = await deploySystem();
    await expect(dao.connect(outsider).createProposal("No votes", ethers.ZeroAddress, 0, "0x"))
      .to.be.revertedWith("DAO: proposer has no voting tokens");
  });

  it("rejects an empty proposal description", async function () {
    const { chair, dao } = await deploySystem();
    await expect(dao.connect(chair).createProposal("", ethers.ZeroAddress, 0, "0x"))
      .to.be.revertedWith("DAO: description is empty");
  });

  it("rejects a zero target with a non-empty action", async function () {
    const { chair, dao } = await deploySystem();
    await expect(dao.connect(chair).createProposal("Invalid", ethers.ZeroAddress, 0, "0x1234"))
      .to.be.revertedWith("DAO: invalid action");
  });

  it("uses snapshot voting power and rejects duplicate votes", async function () {
    const { partner, member, outsider, supplier, token, dao } = await deploySystem();
    const proposalId = await createTokenTransfer({ dao, token, proposer: partner, supplier });

    await (await token.connect(partner).transfer(outsider.address, units(40))).wait();
    await expect(dao.connect(partner).castVote(proposalId, true))
      .to.emit(dao, "VoteCast").withArgs(proposalId, partner.address, true, units(100));
    await expect(dao.connect(partner).castVote(proposalId, true))
      .to.be.revertedWith("DAO: already voted");
    await expect(dao.connect(outsider).castVote(proposalId, true))
      .to.be.revertedWith("DAO: no voting power at snapshot");
    await expect(dao.connect(member).castVote(proposalId, true)).to.not.be.reverted;
  });

  it("emits a treasury deposit event when receiving ETH", async function () {
    const { chair, dao } = await deploySystem();
    const amount = ethers.parseEther("1");
    await expect(chair.sendTransaction({ to: await dao.getAddress(), value: amount }))
      .to.emit(dao, "TreasuryDeposit").withArgs(chair.address, amount);
    expect(await ethers.provider.getBalance(await dao.getAddress())).to.equal(amount);
  });

  it("reports defeated when participation does not reach quorum", async function () {
    const { partner, supplier, token, dao } = await deploySystem();
    const proposalId = await createTokenTransfer({ dao, token, proposer: partner, supplier });
    await (await dao.connect(partner).castVote(proposalId, true)).wait();
    const proposal = await dao.getProposal(proposalId);
    await minePast(proposal.deadline);
    expect(await dao.state(proposalId)).to.equal("Defeated: quorum not reached");
  });

  it("requires a majority of votes cast after reaching quorum", async function () {
    const { partner, member, supplier, token, dao } = await deploySystem();
    const proposalId = await createTokenTransfer({ dao, token, proposer: partner, supplier });
    await (await dao.connect(partner).castVote(proposalId, true)).wait();
    await (await dao.connect(member).castVote(proposalId, false)).wait();
    const proposal = await dao.getProposal(proposalId);
    await minePast(proposal.deadline);
    expect(await dao.state(proposalId)).to.equal("Defeated");
  });

  it("executes an approved token transfer after the deadline", async function () {
    const { partner, member, supplier, token, dao } = await deploySystem();
    const proposalId = await createTokenTransfer({ dao, token, proposer: partner, supplier });
    await (await dao.connect(partner).castVote(proposalId, true)).wait();
    await expect(dao.connect(member).castVote(proposalId, true))
      .to.emit(dao, "VoteCast").withArgs(proposalId, member.address, true, units(150));
    const proposal = await dao.getProposal(proposalId);
    await minePast(proposal.deadline);
    expect(await dao.state(proposalId)).to.equal("Succeeded");

    await expect(dao.executeProposal(proposalId))
      .to.emit(dao, "ProposalExecuted").withArgs(proposalId, await token.getAddress(), 0);
    expect(await token.balanceOf(supplier.address)).to.equal(units(50));
    expect(await token.balanceOf(await dao.getAddress())).to.equal(0);
    expect(await dao.state(proposalId)).to.equal("Executed");
  });

  it("does not allow voting after the deadline", async function () {
    const { partner, outsider, supplier, token, dao } = await deploySystem();
    const proposalId = await createTokenTransfer({ dao, token, proposer: partner, supplier });
    const proposal = await dao.getProposal(proposalId);
    await minePast(proposal.deadline);
    await expect(dao.connect(outsider).castVote(proposalId, true))
      .to.be.revertedWith("DAO: voting has ended");
  });

  it("pays native ETH to the approved recipient and rejects a second execution", async function () {
    const { chair, partner, member, outsider, supplier, dao } = await deploySystem();
    const daoAddress = await dao.getAddress();
    const amount = ethers.parseEther("0.2");
    await (await chair.sendTransaction({ to: daoAddress, value: ethers.parseEther("0.25") })).wait();
    await (await dao.connect(partner).createProposal("Pay supplier in ETH", supplier.address, amount, "0x")).wait();
    const id = await dao.proposalCount();
    await (await dao.connect(partner).castVote(id, true)).wait();
    await (await dao.connect(member).castVote(id, true)).wait();
    await minePast((await dao.getProposal(id)).deadline);

    const transaction = await dao.connect(outsider).executeProposal(id);
    await expect(transaction).to.changeEtherBalances([dao, supplier], [-amount, amount]);
    await expect(transaction).to.emit(dao, "ProposalExecuted").withArgs(id, supplier.address, amount);
    await expect(dao.connect(outsider).executeProposal(id)).to.be.revertedWith("DAO: proposal not passed");
  });

  it("keeps an approved proposal executable when an unfunded ETH payment reverts", async function () {
    const { partner, member, supplier, dao } = await deploySystem();
    await (await dao.connect(partner).createProposal(
      "Pay supplier in ETH", supplier.address, ethers.parseEther("0.2"), "0x"
    )).wait();
    const id = await dao.proposalCount();
    await (await dao.connect(partner).castVote(id, true)).wait();
    await (await dao.connect(member).castVote(id, true)).wait();
    await minePast((await dao.getProposal(id)).deadline);

    await expect(dao.executeProposal(id)).to.be.revertedWith("DAO: action failed");
    expect((await dao.getProposal(id)).executed).to.equal(false);
    expect(await dao.state(id)).to.equal("Succeeded");
  });

  it("does not allow execution before the proposal succeeds", async function () {
    const { partner, supplier, token, dao } = await deploySystem();
    const proposalId = await createTokenTransfer({ dao, token, proposer: partner, supplier });
    await (await dao.connect(partner).castVote(proposalId, true)).wait();
    await expect(dao.executeProposal(proposalId)).to.be.revertedWith("DAO: proposal not passed");
  });

  it("rejects invalid proposal IDs and constructor settings", async function () {
    const { dao, token } = await deploySystem();
    await expect(dao.getProposal(0)).to.be.revertedWith("DAO: proposal does not exist");
    const DAO = await ethers.getContractFactory("StudentClubDAO");
    await expect(DAO.deploy(ethers.ZeroAddress, 10, 2000)).to.be.revertedWith("DAO: token is zero address");
    await expect(DAO.deploy(await token.getAddress(), 0, 2000)).to.be.revertedWith("DAO: voting period is zero");
    await expect(DAO.deploy(await token.getAddress(), 10, 10001)).to.be.revertedWith("DAO: invalid quorum");
  });
});
