import type { RaritySealProps } from "../themes/slots";

export function ClearRankChip({ rarity }: RaritySealProps) {
  return (
    <span className="seal">
      <span className="medal">{rarity}</span>
    </span>
  );
}
