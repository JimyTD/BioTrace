import { hasMessage, t, type MessageKey } from "@biotrace/messages";
import type { PetCollectionEntry } from "../api";
import { speciesEntryName } from "../speciesSearch";

export function PetCaption({ entry }: { entry: PetCollectionEntry }) {
  const rank = `rarity.${entry.rarity}`;
  return (
    <span className="field-only pet-caption">
      <strong>{speciesEntryName(entry, t("detail.unnamed"))}</strong>
      {entry.rarity && (
        <span className={`rarity-badge rarity-${entry.rarity}`} title={hasMessage(rank) ? t(rank as MessageKey) : entry.rarity}>
          {entry.rarity}
        </span>
      )}
      {entry.scientificName && entry.commonName && <i lang="la">{entry.scientificName}</i>}
    </span>
  );
}
