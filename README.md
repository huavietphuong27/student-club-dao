# DAO for Student Club Governance

A local blockchain application for managing a student club treasury. Members propose and vote on payments using SCG governance tokens. The DAO can pay approved proposals in SCG or ETH.

## Run locally

Use Node.js 22 or later. Install dependencies and run the contract tests:

```bash
npm ci
npm test
```

Start Ganache on chain ID `1337`. The project defaults to `http://127.0.0.1:7545`. Set `GANACHE_RPC_URL` before deployment if Ganache uses a different port.

```bash
npm run deploy:ganache
npm run demo:ganache
npm run verify:ganache
npm run dev
```

Open the URL printed by Vite. The deployment script writes the contract addresses used by the web app. Connect MetaMask to the same local Ganache network to submit transactions. The dashboard can read proposal and treasury data without a wallet.

In Remix Desktop, open the two Solidity files from `contracts/` and connect the external HTTP provider to the same local RPC. The project uses Solidity `0.8.34`, the Paris EVM target, and 200 optimizer runs. Use the addresses generated in `deployments/ganache.json` to inspect the deployed contracts.

## Project structure

- `contracts/`: SCG token and DAO smart contracts
- `frontend/`: Vite web app using ethers.js
- `scripts/`: deployment, demo, verification, and gas measurements
- `test/`: contract tests

Use local test accounts and assets for the demo.
