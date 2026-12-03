import { h, Fragment } from 'preact';
import { MiningProSheet } from './MiningProSheet.jsx';
import { WalletAccountSheets } from './WalletAccountSheets.jsx';
import { ChainUtilitySheets } from './ChainUtilitySheets.jsx';
import { DAppAndWcSheets } from './DAppAndWcSheets.jsx';
import { PerpToolsSheets } from './PerpToolsSheets.jsx';
import { EarnStakeSheet } from './EarnStakeSheet.jsx';

/**
 * Aggregated tools and chain modal bottom sheets.
 * Composed in preserved DOM order for Mining, Wallet/Account, Chain Utilities,
 * WalletConnect/DApp Browser, Perpetuals, and Earn Staking.
 */
export function ToolsAndChainSheets() {
  return (
    <Fragment>
      <MiningProSheet />
      <WalletAccountSheets />
      <ChainUtilitySheets />
      <DAppAndWcSheets />
      <PerpToolsSheets />
      <EarnStakeSheet />
    </Fragment>
  );
}

export default ToolsAndChainSheets;
