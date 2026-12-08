// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @notice Minimal ERC-20 style token with historical balance snapshots.
/// @dev Votes are read from the proposal snapshot block, so transfers after a
///      proposal is created cannot reuse voting power for that proposal.
contract ClubGovernanceToken {
    string public constant name = "Student Club Governance";
    string public constant symbol = "SCG";
    uint8 public constant decimals = 18;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    struct Checkpoint { uint48 fromBlock; uint208 value; }
    mapping(address => Checkpoint[]) private _accountCheckpoints;
    Checkpoint[] private _supplyCheckpoints;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(uint256 initialSupply) { _mint(msg.sender, initialSupply); }

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 approved = allowance[from][msg.sender];
        require(approved >= amount, "Token: allowance too low");
        if (approved != type(uint256).max) {
            allowance[from][msg.sender] = approved - amount;
            emit Approval(from, msg.sender, allowance[from][msg.sender]);
        }
        _transfer(from, to, amount);
        return true;
    }

    function getPastVotes(address account, uint256 blockNumber) external view returns (uint256) {
        require(blockNumber < block.number, "Token: block not yet mined");
        return _lookup(_accountCheckpoints[account], blockNumber);
    }

    function getPastTotalSupply(uint256 blockNumber) external view returns (uint256) {
        require(blockNumber < block.number, "Token: block not yet mined");
        return _lookup(_supplyCheckpoints, blockNumber);
    }

    function _transfer(address from, address to, uint256 amount) internal {
        require(to != address(0), "Token: transfer to zero address");
        uint256 balance = balanceOf[from];
        require(balance >= amount, "Token: balance too low");
        unchecked { balanceOf[from] = balance - amount; }
        balanceOf[to] += amount;
        _writeCheckpoint(_accountCheckpoints[from], balanceOf[from]);
        _writeCheckpoint(_accountCheckpoints[to], balanceOf[to]);
        emit Transfer(from, to, amount);
    }

    function _mint(address account, uint256 amount) internal {
        require(account != address(0), "Token: mint to zero address");
        uint256 newSupply = totalSupply + amount;
        require(newSupply <= type(uint208).max, "Token: supply too large");
        totalSupply = newSupply;
        balanceOf[account] += amount;
        _writeCheckpoint(_supplyCheckpoints, totalSupply);
        _writeCheckpoint(_accountCheckpoints[account], balanceOf[account]);
        emit Transfer(address(0), account, amount);
    }

    function _writeCheckpoint(Checkpoint[] storage checkpoints, uint256 value) private {
        require(value <= type(uint208).max, "Token: votes too large");
        uint48 currentBlock = uint48(block.number);
        uint256 length = checkpoints.length;
        if (length > 0 && checkpoints[length - 1].fromBlock == currentBlock) {
            checkpoints[length - 1].value = uint208(value);
        } else {
            checkpoints.push(Checkpoint(currentBlock, uint208(value)));
        }
    }

    function _lookup(Checkpoint[] storage checkpoints, uint256 blockNumber) private view returns (uint256) {
        uint256 low;
        uint256 high = checkpoints.length;
        while (low < high) {
            uint256 mid = (low + high) / 2;
            if (checkpoints[mid].fromBlock > blockNumber) high = mid;
            else low = mid + 1;
        }
        return high == 0 ? 0 : checkpoints[high - 1].value;
    }
}
