import { ethers } from "ethers";
import "./styles.css";

const tokenAbi = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
  "function getPastVotes(address account, uint256 blockNumber) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)"
];

const daoAbi = [
  "function governanceToken() view returns (address)",
  "function votingPeriod() view returns (uint256)",
  "function quorumBps() view returns (uint256)",
  "function proposalCount() view returns (uint256)",
  "function getProposal(uint256 proposalId) view returns ((address proposer,address target,uint256 value,uint256 snapshotBlock,uint256 deadline,uint256 votesFor,uint256 votesAgainst,bool executed,string description,bytes callData))",
  "function state(uint256 proposalId) view returns (string)",
  "function hasVoted(uint256 proposalId, address account) view returns (bool)",
  "function createProposal(string description,address target,uint256 value,bytes callData) returns (uint256)",
  "function castVote(uint256 proposalId,bool support)",
  "function executeProposal(uint256 proposalId)",
  "event ProposalCreated(uint256 indexed proposalId,address indexed proposer,address indexed target,uint256 value,uint256 snapshotBlock,uint256 deadline,string description)",
  "event VoteCast(uint256 indexed proposalId,address indexed voter,bool support,uint256 weight)",
  "event ProposalExecuted(uint256 indexed proposalId,address indexed target,uint256 value)",
  "event TreasuryDeposit(address indexed sender,uint256 amount)"
];

const $ = (selector) => document.querySelector(selector);
const state = { config: null, provider: null, account: null, token: null, dao: null, tokenDecimals: 18, connecting: false };

function notify(message, kind = "info") {
  const notice = $("#notice");
  notice.textContent = message;
  notice.className = `notice ${kind}`;
}

function shortAddress(address) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function formatScg(value) {
  return Number(ethers.formatUnits(value, state.tokenDecimals)).toLocaleString("en-US", { maximumFractionDigits: 3 });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function addActivity(text) {
  const list = $("#activity-list");
  const placeholder = list.querySelector(".activity-empty");
  if (placeholder) placeholder.remove();
  const item = document.createElement("li");
  item.innerHTML = `<span class="activity-dot"></span><span>${escapeHtml(text)}</span><time>${new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}</time>`;
  list.prepend(item);
  while (list.children.length > 8) list.lastElementChild.remove();
}

async function loadConfig() {
  try {
    const response = await fetch("/deployment.json", { cache: "no-store" });
    if (!response.ok) throw new Error("deployment.json not found");
    state.config = await response.json();
  } catch {
    state.config = null;
  }
  const contracts = state.config?.contracts;
  if (!contracts?.ClubGovernanceToken || !contracts?.StudentClubDAO) {
    notify("Contract addresses are missing. Run npm run deploy:ganache to deploy the contracts and write the configuration.", "warning");
    $("#connection-status").textContent = "Contracts not configured";
    $("#network-pill").classList.add("offline");
  }
}

async function ensureGanache() {
  const expected = Number(state.config?.chainId || 1337);
  const current = Number(await window.ethereum.request({ method: "eth_chainId" }));
  if (current === expected) return;
  const chainId = `0x${expected.toString(16)}`;
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  } catch (error) {
    if (error.code !== 4902) throw error;
    await window.ethereum.request({
      method: "wallet_addEthereumChain",
      params: [{
        chainId,
        chainName: state.config?.network || "Ganache Local",
        nativeCurrency: { name: "Ethereum", symbol: "ETH", decimals: 18 },
        rpcUrls: [state.config?.rpcUrl || "http://127.0.0.1:7545"]
      }]
    });
  }
}

async function prepareConnection(provider, runner, account = null) {
  const tokenAddress = state.config.contracts.ClubGovernanceToken;
  const daoAddress = state.config.contracts.StudentClubDAO;
  const [tokenCode, daoCode] = await Promise.all([provider.getCode(tokenAddress), provider.getCode(daoAddress)]);
  if (tokenCode === "0x" || daoCode === "0x") {
    throw new Error("Contracts not found. Check the Ganache RPC endpoint and the addresses in the deployment configuration.");
  }
  const token = new ethers.Contract(tokenAddress, tokenAbi, runner);
  const dao = new ethers.Contract(daoAddress, daoAbi, runner);
  const [linkedToken, decimals] = await Promise.all([dao.governanceToken(), token.decimals()]);
  if (ethers.getAddress(linkedToken) !== ethers.getAddress(tokenAddress)) {
    throw new Error("The DAO uses a different token than the one in the deployment configuration.");
  }
  return { provider, account, token, dao, tokenDecimals: Number(decimals) };
}

async function connectWallet() {
  if (state.connecting) return;
  state.connecting = true;
  const button = $("#connect-wallet");
  button.disabled = true;
  let previous;
  try {
    if (!state.config?.contracts?.ClubGovernanceToken || !state.config?.contracts?.StudentClubDAO) {
      throw new Error("Deploy the contracts with npm run deploy:ganache first.");
    }
    if (!window.ethereum) throw new Error("MetaMask was not detected. Open this page in a browser with MetaMask enabled.");
    await ensureGanache();
    const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
    if (!accounts.length) throw new Error("MetaMask has not authorized an account for this page.");

    const provider = new ethers.BrowserProvider(window.ethereum);
    const signer = await provider.getSigner();
    const account = await signer.getAddress();
    const connection = await prepareConnection(provider, signer, account);
    previous = { provider: state.provider, account: state.account, token: state.token, dao: state.dao, tokenDecimals: state.tokenDecimals };
    Object.assign(state, connection);

    await refreshAll();
    $("#connect-wallet").textContent = shortAddress(state.account);
    $("#connection-status").textContent = `Connected: ${shortAddress(state.account)}`;
    $("#network-pill").classList.remove("offline");
    $("#refresh").disabled = false;
    $("#submit-proposal").disabled = false;
    previous.provider?.destroy();
    bindEvents();
    notify("MetaMask is connected to the contracts on Ganache.", "success");
  } catch (error) {
    if (previous) {
      state.provider.destroy();
      Object.assign(state, previous);
    }
    notify(error.shortMessage || error.reason || error.message || "Could not connect the wallet.", "error");
  } finally {
    state.connecting = false;
    button.disabled = Boolean(state.account);
  }
}

function bindEvents() {
  const reportError = (error) => notify(error.shortMessage || error.message, "warning");
  const eventLabels = ["ProposalCreated", "VoteCast", "ProposalExecuted", "TreasuryDeposit"];
  for (const eventName of eventLabels) {
    state.dao.on(eventName, (...args) => {
      const event = args.at(-1);
      addActivity(`${eventName} · block ${event.log.blockNumber}`);
      refreshAll().catch(reportError);
    }).catch(reportError);
  }
  state.token.on("Transfer", (...args) => {
    const event = args.at(-1);
    addActivity(`SCG Transfer · block ${event.log.blockNumber}`);
    refreshStats().catch(reportError);
  }).catch(reportError);
  state.provider.on("block", () => refreshProposals().catch(reportError)).catch(reportError);
}

async function refreshStats() {
  if (!state.dao || !state.token || !state.provider) return;
  const [tokenBalance, supply, daoTokenBalance, daoEthBalance, quorum, votingPeriod] = await Promise.all([
    state.account ? state.token.balanceOf(state.account) : null,
    state.token.totalSupply(),
    state.token.balanceOf(await state.dao.getAddress()),
    state.provider.getBalance(await state.dao.getAddress()),
    state.dao.quorumBps(),
    state.dao.votingPeriod()
  ]);
  $("#user-balance").textContent = tokenBalance === null ? "—" : formatScg(tokenBalance);
  $("#total-supply").textContent = `${formatScg(supply)} SCG`;
  $("#treasury-token").textContent = formatScg(daoTokenBalance);
  $("#treasury-eth").textContent = `${Number(ethers.formatEther(daoEthBalance)).toLocaleString("en-US", { maximumFractionDigits: 4 })} ETH`;
  $("#voting-rules").textContent = `${Number(quorum) / 100}% quorum`;
  $("#voting-period").textContent = `${votingPeriod.toString()}-block voting period`;
}

function describeAction(proposal) {
  if (proposal.target === ethers.ZeroAddress) return "No treasury payment";
  if (proposal.callData === "0x") {
    return proposal.value > 0n
      ? `Transfer ${ethers.formatEther(proposal.value)} ETH → ${proposal.target}`
      : `Call ${proposal.target} with 0 ETH`;
  }
  if (proposal.target === ethers.getAddress(state.config.contracts.ClubGovernanceToken) && proposal.value === 0n) {
    try {
      const [recipient, amount] = state.token.interface.decodeFunctionData("transfer", proposal.callData);
      return `Transfer ${ethers.formatUnits(amount, state.tokenDecimals)} SCG → ${recipient}`;
    } catch {
      // Actions other than a plain SCG transfer show their address and raw data.
    }
  }
  return `Call ${proposal.target} with ${ethers.formatEther(proposal.value)} ETH · ${proposal.callData}`;
}

function stateBadge(proposalState) {
  const styles = {
    Active: "badge-active",
    Succeeded: "badge-success",
    Executed: "badge-executed",
    Defeated: "badge-danger",
    "Defeated: quorum not reached": "badge-danger"
  };
  return `<span class="badge ${styles[proposalState] || "badge-muted"}">${escapeHtml(proposalState)}</span>`;
}

async function refreshProposals() {
  if (!state.dao) return;
  const count = Number(await state.dao.proposalCount());
  const proposals = await Promise.all(Array.from({ length: count }, async (_, index) => {
    const id = index + 1;
    const [proposal, proposalState, voted] = await Promise.all([
      state.dao.getProposal(id),
      state.dao.state(id),
      state.account ? state.dao.hasVoted(id, state.account) : false
    ]);
    const votingPower = state.account && proposalState === "Active" && !voted
      ? await state.token.getPastVotes(state.account, proposal.snapshotBlock)
      : 0n;
    return { id, proposal, proposalState, voted, votingPower };
  }));

  const container = $("#proposal-list");
  if (!proposals.length) {
    container.innerHTML = '<div class="empty-state"><span class="empty-icon">◇</span><h3>No proposals yet</h3><p>The first proposal will appear here.</p></div>';
    return;
  }
  container.innerHTML = proposals.reverse().map(({ id, proposal, proposalState, voted, votingPower }) => {
    const forVotes = formatScg(proposal.votesFor);
    const againstVotes = formatScg(proposal.votesAgainst);
    const canVote = proposalState === "Active" && !voted && votingPower > 0n;
    const canExecute = state.account && proposalState === "Succeeded" && !proposal.executed;
    const actions = canVote
      ? `<div class="proposal-actions"><button class="button button-vote" data-action="vote-yes" data-id="${id}">Vote in favor</button><button class="button button-reject" data-action="vote-no" data-id="${id}">Vote against</button></div>`
      : canExecute
        ? `<div class="proposal-actions"><button class="button button-primary" data-action="execute" data-id="${id}">Execute proposal</button></div>`
        : `<div class="proposal-footer-note">${voted ? "You already voted on this proposal." : "No action available."}</div>`;
    return `<article class="proposal-card">
      <div class="proposal-top"><span class="proposal-id">PROPOSAL #${id}</span>${stateBadge(proposalState)}</div>
      <h3>${escapeHtml(proposal.description)}</h3>
      <p class="proposal-action-detail">${escapeHtml(describeAction(proposal))}</p>
      <div class="proposal-meta"><span>Proposer</span><strong>${escapeHtml(shortAddress(proposal.proposer))}</strong><span>Deadline</span><strong>Block ${proposal.deadline.toString()}</strong></div>
      <div class="vote-track"><span class="vote-for" style="width:${Math.min(Number(proposal.votesFor * 100n / ((proposal.votesFor + proposal.votesAgainst) || 1n)), 100)}%"></span></div>
      <div class="vote-counts"><span><b>${forVotes}</b> SCG in favor</span><span><b>${againstVotes}</b> SCG against</span></div>
      ${actions}
    </article>`;
  }).join("");
}

async function refreshAll() {
  await Promise.all([refreshStats(), refreshProposals()]);
}

async function handleProposal(event) {
  event.preventDefault();
  if (!state.account) return notify("Connect MetaMask first.", "warning");
  const button = $("#submit-proposal");
  button.disabled = true;
  button.textContent = "Sending transaction…";
  try {
    const description = $("#description").value.trim();
    const recipient = ethers.getAddress($("#recipient").value.trim());
    if (recipient === ethers.ZeroAddress) throw new Error("Enter a recipient other than the zero address.");
    const amount = $("#amount").value;
    if (!description || !amount || Number(amount) <= 0) throw new Error("Enter a description and an amount greater than zero.");

    let target;
    let value;
    let callData;
    if ($("#action-type").value === "scg") {
      target = await state.token.getAddress();
      value = 0n;
      callData = state.token.interface.encodeFunctionData("transfer", [recipient, ethers.parseUnits(amount, state.tokenDecimals)]);
    } else {
      target = recipient;
      value = ethers.parseEther(amount);
      callData = "0x";
    }
    const tx = await state.dao.createProposal(description, target, value, callData);
    const receipt = await tx.wait();
    addActivity(`ProposalCreated · block ${receipt.blockNumber}`);
    notify("Proposal created. Voting is now open.", "success");
    event.target.reset();
    await refreshAll();
  } catch (error) {
    notify(error.shortMessage || error.reason || error.message || "Could not create the proposal.", "error");
  } finally {
    button.disabled = false;
    button.textContent = "Create proposal";
  }
}

async function handleProposalAction(event) {
  const button = event.target.closest("button[data-action]");
  if (!button || !state.account) return;
  const proposalId = BigInt(button.dataset.id);
  const action = button.dataset.action;
  button.disabled = true;
  try {
    let tx;
    if (action === "vote-yes") tx = await state.dao.castVote(proposalId, true);
    if (action === "vote-no") tx = await state.dao.castVote(proposalId, false);
    if (action === "execute") tx = await state.dao.executeProposal(proposalId);
    const receipt = await tx.wait();
    addActivity(`${action === "execute" ? "ProposalExecuted" : "VoteCast"} · block ${receipt.blockNumber}`);
    notify(action === "execute" ? "Proposal executed on Ganache." : "Your vote was recorded.", "success");
    await refreshAll();
  } catch (error) {
    notify(error.shortMessage || error.reason || error.message || "Transaction failed.", "error");
  } finally {
    button.disabled = false;
  }
}

$("#connect-wallet").addEventListener("click", connectWallet);
$("#refresh").addEventListener("click", () => refreshAll().catch((error) => notify(error.message, "error")));
$("#proposal-form").addEventListener("submit", handleProposal);
$("#proposal-list").addEventListener("click", handleProposalAction);
$("#action-type").addEventListener("change", (event) => {
  const isEth = event.target.value === "eth";
  $("#amount-label").textContent = isEth ? "ETH amount" : "SCG amount";
  $("#action-help").textContent = isEth ? "The treasury must hold enough ETH to cover the payment." : "The treasury must hold enough SCG to cover the payment.";
});

async function loadReadOnly() {
  if (!state.config?.contracts?.ClubGovernanceToken || !state.config?.contracts?.StudentClubDAO) return;
  const rpc = new URL(state.config.rpcUrl);
  if (rpc.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(rpc.hostname)) {
    throw new Error("The configured RPC URL must point to Ganache on this computer.");
  }
  const request = new ethers.FetchRequest(rpc.href);
  request.timeout = 3500;
  const provider = new ethers.JsonRpcProvider(request);
  try {
    const chainId = await provider.send("eth_chainId", []);
    if (Number(chainId) !== Number(state.config.chainId)) throw new Error("The RPC chain ID does not match the deployment configuration.");
    const connection = await prepareConnection(provider, provider);
    if (state.provider || state.connecting) return provider.destroy();
    Object.assign(state, connection);
    await refreshAll();
    if (state.provider !== provider || state.connecting) return;
    $("#refresh").disabled = false;
    $("#connection-status").textContent = "Viewing live Ganache data";
    $("#network-pill").classList.remove("offline");
    notify("Connect MetaMask to create, vote on, or execute proposals.", "info");
  } catch (error) {
    if (state.provider === provider) Object.assign(state, { provider: null, token: null, dao: null });
    provider.destroy();
    throw error;
  }
}

window.addEventListener("load", async () => {
  await loadConfig();
  if (window.ethereum) {
    const resetConnection = () => {
      if (state.account && !state.connecting) window.location.reload();
    };
    window.ethereum.on("accountsChanged", resetConnection);
    window.ethereum.on("chainChanged", resetConnection);
  }
  loadReadOnly().catch(() => {
    if (!state.provider && !state.connecting) {
      notify("Could not reach Ganache. Start the local workspace and check the RPC configuration.", "warning");
    }
  });
});
