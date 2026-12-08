import { defaultAbis, legacyUniswapV3RouterAbi } from "./default-abis";

export type SavedAbi = { name: string; abi: string };

export const normalizeSavedAbiList = (value: unknown): Array<SavedAbi> => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(
    (item): item is SavedAbi =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as SavedAbi).name === "string" &&
      typeof (item as SavedAbi).abi === "string",
  );
};

export const hasDuplicateAbiName = (
  savedAbis: Array<SavedAbi>,
  candidateName: string,
  ignoreIndex?: number,
) => {
  const normalizedName = candidateName.trim();
  if (!normalizedName) {
    return false;
  }

  return savedAbis.some(
    (item, index) => index !== ignoreIndex && item.name.trim() === normalizedName,
  );
};

export const upsertSavedAbiByName = (
  savedAbis: Array<SavedAbi>,
  nextAbi: SavedAbi,
) => {
  const normalizedName = nextAbi.name.trim();
  const normalizedItem = { ...nextAbi, name: normalizedName };
  const existingIndex = savedAbis.findIndex(
    (item) => item.name.trim() === normalizedName,
  );

  if (existingIndex === -1) {
    return {
      abiList: [...savedAbis, normalizedItem],
      index: savedAbis.length,
      replaced: false,
    };
  }

  return {
    abiList: savedAbis.map((item, index) =>
      index === existingIndex ? normalizedItem : item,
    ),
    index: existingIndex,
    replaced: true,
  };
};

const ABI_LIST_KEY = "abiList";
const DEFAULT_ABIS_SEEDED_KEY = "chainbox:default-abis:v1";
const ROUTER02_MIGRATED_KEY = "chainbox:default-abis:v2";

// Seed once per browser, including existing users. Never replace a saved ABI
// with the same name, and respect later edits/deletions.
export const loadSavedAbis = (
  storage: Pick<Storage, "getItem" | "setItem">,
): SavedAbi[] => {
  let saved: SavedAbi[] = [];
  try {
    saved = normalizeSavedAbiList(JSON.parse(storage.getItem(ABI_LIST_KEY) || "[]"));
  } catch {
    // Recover from malformed legacy JSON.
  }
  if (storage.getItem(ROUTER02_MIGRATED_KEY) !== "1") {
    const router = defaultAbis.find((item) => item.name === "UniswapV3Router")!;
    const hasLegacyDefault = saved.some((item) =>
      item.name === router.name && item.abi === legacyUniswapV3RouterAbi,
    );
    if (hasLegacyDefault) {
      saved = saved.map((item) =>
        item.name === router.name && item.abi === legacyUniswapV3RouterAbi ? router : item,
      );
      if (storage.getItem("currentAbi") === legacyUniswapV3RouterAbi) {
        storage.setItem("currentAbi", router.abi);
      }
      storage.setItem(ABI_LIST_KEY, JSON.stringify(saved));
    }
    storage.setItem(ROUTER02_MIGRATED_KEY, "1");
  }
  if (storage.getItem(DEFAULT_ABIS_SEEDED_KEY) === "1") return saved;

  const missing = defaultAbis.filter((item) => !hasDuplicateAbiName(saved, item.name));
  const seeded = [...missing, ...saved];
  storage.setItem(ABI_LIST_KEY, JSON.stringify(seeded));
  storage.setItem(DEFAULT_ABIS_SEEDED_KEY, "1");
  return seeded;
};
