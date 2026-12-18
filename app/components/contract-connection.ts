import type { Dispatch, SetStateAction } from "react";

export type ContractConnection = {
  address: string;
  setAddress: Dispatch<SetStateAction<string>>;
};
