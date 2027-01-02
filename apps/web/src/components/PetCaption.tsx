import { hasMessage, t, type MessageKey } from "@biotrace/messages";
import type { PetCollectionEntry } from "../api";
import { taxonDisplay } from "../taxonDisplay";

export function PetCaption({ entry }: { entry: PetCollectionEntry }) {
  const rank = `rarity.${entry.rarity}`;
  const names = taxonDisplay(entry);
  return (
    <span className="field-only pet-caption">
      <strong>{names.title ?? t("detail.unnamed")}</strong>
      {entry.rarity && (
        <span className={`rarity-badge rarity-${entry.rarity}`} title={hasMessage(rank) ? t(rank as MessageKey) : entry.rarity}>
          {entry.rarity}
        </span>
      )}
      {names.scientificName && names.commonName && <i lang="la">{names.scientificName}</i>}
    </span>
  );
}
