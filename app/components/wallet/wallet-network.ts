import { BrowserProvider, type Eip1193Provider } from "ethers";

type ChainMetadata = { id: number; name: string; nativeCurrency: { symbol: string } };

export function getWalletNetwork(chainId: number, chain?: ChainMetadata) {
  const known = chain?.id === chainId ? chain : undefined;
  return {
    chainId,
    name: known?.name ?? `Chain #${chainId}`,
    symbol: known?.nativeCurrency.symbol ?? "原生币",
  };
}

export function createWalletProvider(transport: Eip1193Provider, network: ReturnType<typeof getWalletNetwork>) {
  // tx.wait checks the receipt again on new blocks. Keep fast chains responsive
  // without changing confirmation depth or starting a second receipt poller.
  const { chainId, name } = network;
  const pollingInterval = chainId === 56 || chainId === 97 ? 750 : 1500;
  return new BrowserProvider(transport, { chainId, name }, { pollingInterval });
}
