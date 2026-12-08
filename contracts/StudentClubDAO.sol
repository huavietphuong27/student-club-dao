// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IClubGovernanceToken {
    function getPastVotes(address account, uint256 blockNumber) external view returns (uint256);
    function getPastTotalSupply(uint256 blockNumber) external view returns (uint256);
}

/// @notice Student-club DAO with token-weighted proposals, voting and execution.
contract StudentClubDAO {
    IClubGovernanceToken public immutable governanceToken;
    uint256 public immutable votingPeriod; // blocks
    uint256 public immutable quorumBps; // 1,000 = 10%
    uint256 public proposalCount;
    bool private _executing;

    enum ProposalStatus { Active, DefeatedQuorum, DefeatedMajority, Succeeded, Executed }

    struct Proposal {
        address proposer;
        address target;
        uint256 value;
        uint256 snapshotBlock;
        uint256 deadline;
        uint256 votesFor;
        uint256 votesAgainst;
        bool executed;
        string description;
        bytes callData;
    }

    mapping(uint256 => Proposal) private _proposals;
    mapping(uint256 => mapping(address => bool)) public hasVoted;

    event ProposalCreated(uint256 indexed proposalId, address indexed proposer, address indexed target,
        uint256 value, uint256 snapshotBlock, uint256 deadline, string description);
    event VoteCast(uint256 indexed proposalId, address indexed voter, bool support, uint256 weight);
    event ProposalExecuted(uint256 indexed proposalId, address indexed target, uint256 value);
    event TreasuryDeposit(address indexed sender, uint256 amount);

    constructor(address tokenAddress, uint256 votingPeriodInBlocks, uint256 quorumBasisPoints) {
        require(tokenAddress != address(0), "DAO: token is zero address");
        require(votingPeriodInBlocks > 0, "DAO: voting period is zero");
        require(quorumBasisPoints > 0 && quorumBasisPoints <= 10_000, "DAO: invalid quorum");
        governanceToken = IClubGovernanceToken(tokenAddress);
        votingPeriod = votingPeriodInBlocks;
        quorumBps = quorumBasisPoints;
    }

    receive() external payable {
        emit TreasuryDeposit(msg.sender, msg.value);
    }

    function createProposal(string calldata description, address target, uint256 value, bytes calldata callData)
        external returns (uint256 proposalId)
    {
        require(bytes(description).length > 0, "DAO: description is empty");
        require(block.number > 0, "DAO: wait for first block");
        uint256 snapshotBlock = block.number - 1;
        require(governanceToken.getPastVotes(msg.sender, snapshotBlock) > 0, "DAO: proposer has no voting tokens");
        require(target != address(0) || (value == 0 && callData.length == 0), "DAO: invalid action");

        proposalId = ++proposalCount;
        uint256 deadline = block.number + votingPeriod;
        _proposals[proposalId] = Proposal({
            proposer: msg.sender, target: target, value: value, snapshotBlock: snapshotBlock,
            deadline: deadline, votesFor: 0, votesAgainst: 0, executed: false,
            description: description, callData: callData
        });
        emit ProposalCreated(proposalId, msg.sender, target, value, snapshotBlock, deadline, description);
    }

    function castVote(uint256 proposalId, bool support) external {
        Proposal storage proposal = _getProposal(proposalId);
        require(block.number > proposal.snapshotBlock, "DAO: voting has not started");
        require(block.number <= proposal.deadline, "DAO: voting has ended");
        require(!hasVoted[proposalId][msg.sender], "DAO: already voted");
        uint256 weight = governanceToken.getPastVotes(msg.sender, proposal.snapshotBlock);
        require(weight > 0, "DAO: no voting power at snapshot");
        hasVoted[proposalId][msg.sender] = true;
        if (support) proposal.votesFor += weight;
        else proposal.votesAgainst += weight;
        emit VoteCast(proposalId, msg.sender, support, weight);
    }

    function state(uint256 proposalId) public view returns (string memory) {
        Proposal storage proposal = _getProposal(proposalId);
        ProposalStatus status = _proposalStatus(proposal);
        if (status == ProposalStatus.Executed) return "Executed";
        if (status == ProposalStatus.Active) return "Active";
        if (status == ProposalStatus.DefeatedQuorum) return "Defeated: quorum not reached";
        if (status == ProposalStatus.DefeatedMajority) return "Defeated";
        return "Succeeded";
    }

    function executeProposal(uint256 proposalId) external {
        Proposal storage proposal = _getProposal(proposalId);
        // Compare the compact enum internally instead of allocating and hashing strings.
        require(_proposalStatus(proposal) == ProposalStatus.Succeeded, "DAO: proposal not passed");
        require(!_executing, "DAO: execution in progress");
        proposal.executed = true;
        _executing = true;
        if (proposal.target != address(0)) {
            (bool success, bytes memory result) = proposal.target.call{value: proposal.value}(proposal.callData);
            if (!success) {
                if (result.length > 0) assembly { revert(add(result, 32), mload(result)) }
                revert("DAO: action failed");
            }
        }
        _executing = false;
        emit ProposalExecuted(proposalId, proposal.target, proposal.value);
    }

    function getProposal(uint256 proposalId) external view returns (Proposal memory) {
        return _getProposal(proposalId);
    }

    function _getProposal(uint256 proposalId) private view returns (Proposal storage proposal) {
        require(proposalId > 0 && proposalId <= proposalCount, "DAO: proposal does not exist");
        return _proposals[proposalId];
    }

    function _proposalStatus(Proposal storage proposal) private view returns (ProposalStatus) {
        if (proposal.executed) return ProposalStatus.Executed;
        if (block.number <= proposal.deadline) return ProposalStatus.Active;

        uint256 supplyAtSnapshot = governanceToken.getPastTotalSupply(proposal.snapshotBlock);
        uint256 quorum = (supplyAtSnapshot * quorumBps) / 10_000;
        if (proposal.votesFor + proposal.votesAgainst < quorum) return ProposalStatus.DefeatedQuorum;
        if (proposal.votesFor <= proposal.votesAgainst) return ProposalStatus.DefeatedMajority;
        return ProposalStatus.Succeeded;
    }
}
