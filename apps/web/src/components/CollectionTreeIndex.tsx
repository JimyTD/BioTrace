import { t } from "@biotrace/messages";
import { useMemo } from "react";
import { collectionTreeDoorUrl } from "../themes/collectionAssets";
import { buildSpeciesTree, chainOf, collectEntries, labelOf, orderKids, type TreeCollectible } from "../tree/treeModel";
import { FieldIcon } from "./FieldIcon";

type Props = {
  entries: TreeCollectible[];
  focusId: string | null;
  onFocusChange: (id: string | null) => void;
  onOpenEntry: (entry: TreeCollectible) => void;
};

export function CollectionTreeIndex({ entries, focusId, onFocusChange, onOpenEntry }: Props) {
  const tree = useMemo(() => buildSpeciesTree(entries), [entries]);
  const branch = tree.byId.get(focusId ?? "") ?? tree.root;
  const collected = collectEntries(branch);
  const children = orderKids(branch.ch).sort((left, right) => right.got - left.got);
  const treeImage = collectionTreeDoorUrl();
  return (
    <div key={branch.id} className="field-tree-index">
      {branch === tree.root ? (
        <div className="field-tree-art">
          {treeImage && <img src={treeImage} alt="" />}
          {children.map(node => (
            <button type="button" key={node.id} data-kingdom={node.la} onClick={() => onFocusChange(node.id)}>
              {labelOf(node)}{node.got > 0 && <sup>{node.got}</sup>}
            </button>
          ))}
        </div>
      ) : (
        <>
          <nav aria-label={t("detail.taxonomy")}>
            <button type="button" onClick={() => onFocusChange(null)}>{t("tree3d.crumbRoot")}</button>
            {chainOf(branch).slice(0, -1).map(ancestor => (
              <button type="button" key={ancestor.id} onClick={() => onFocusChange(ancestor.id)}>{labelOf(ancestor)}</button>
            ))}
          </nav>
          <h2>{labelOf(branch)}{branch.zh && <i lang="la">{branch.la}</i>}</h2>
        </>
      )}
      {(branch !== tree.root || branch.got > 0) && (
        <p>
          {t("tree3d.statGot", { count: branch.got })}
          {branch.got > collected.length && t("tree3d.sheetCap", { shown: collected.length })}
        </p>
      )}
      <div className="field-tree-faces">
        {collected.map(record => (
          <button type="button" key={record.track + record.id} onClick={() => onOpenEntry(record)}>
            {record.coverDisplayUrl && <img src={record.coverDisplayUrl} alt="" loading="lazy" />}
            {record.commonName || record.scientificName || t("tree3d.unnamed")}
            {record.track === "pet" && <small>{t("listTag.domesticated")}</small>}
          </button>
        ))}
      </div>
      {branch !== tree.root && children.map(node => (
        <button className="field-tree-branch" type="button" key={node.id} onClick={() => onFocusChange(node.id)}>
          <span>{labelOf(node)} {node.zh && <i lang="la">{node.la}</i>}</span>
          {node.got > 0 && <small>{t("tree3d.gotCount", { count: node.got })}</small>}
          <FieldIcon name="next" size={16} />
        </button>
      ))}
    </div>
  );
}
