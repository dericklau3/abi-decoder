import type { Dispatch, SetStateAction } from "react";

export type ContractConnection = {
  rpcUrl: string;
  address: string;
  setRpcUrl: Dispatch<SetStateAction<string>>;
  setAddress: Dispatch<SetStateAction<string>>;
};
