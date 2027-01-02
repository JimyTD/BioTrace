import { t } from "@biotrace/messages";
import { collectionTreeDoorUrl } from "../themes/collectionAssets";
import { KINGDOM_VIS } from "../tree/geom";
import {
  type SpeciesTree, chainOf, collectEntries, collectionSummary, isDomestic, labelOf, orderKids,
  rankLabel, recordName, resolveTreeNode, type TreeCollectible,
} from "../tree/treeModel";
import { FieldIcon } from "./FieldIcon";
import type { CatalogueBrowser } from "../tree/useCatalogueBrowser";

type Props = {
  tree: SpeciesTree;
  browser?: CatalogueBrowser;
  focusId: string | null;
  onFocusChange: (id: string | null) => void;
  onOpenEntry: (entry: TreeCollectible) => void;
};

export function CollectionTreeIndex({ tree, focusId, onFocusChange, onOpenEntry, browser }: Props) {
  const branch = resolveTreeNode(tree, focusId) ?? tree.root;
  const collected = collectEntries(branch);
  const children = orderKids(branch.ch).sort((left, right) => right.got - left.got);
  const treeImage = collectionTreeDoorUrl();
  return (
    <div key={branch.id} className="field-tree-index">
      {browser?.enabled && (
        <div className="species-toolbar">
          <input type="search" className="input" autoComplete="off" maxLength={160}
            placeholder={t("tree3d.catalogueSearch")} aria-label={t("tree3d.catalogueSearch")}
            value={browser.query} onChange={e=>browser.setQuery(e.target.value)} />
        </div>
      )}
      {browser?.enabled && browser.query.trim() && (
        <>
          {browser.searchFailed ? <p>{t("tree3d.catalogueUnavailable")}</p> :
            browser.searching ? <p>{t("tree3d.growing")}</p> :
              !browser.hits.length ? <p>{t("tree3d.catalogueEmpty")}</p> : null}
          {browser.hits.map(hit=>(
            <button type="button" className="field-tree-branch" key={hit.taxonId}
              onClick={()=>{browser.setQuery("");onFocusChange(hit.taxonId);}}>
              <span>{hit.displayName}{hit.name!==hit.displayName && <i lang="la">{hit.name}</i>}
                <small>{rankLabel(hit.rank)} · {hit.kingdom}{hit.parent && <> · {hit.parent}</>}</small>
              </span>
              <FieldIcon name="next" size={16} />
            </button>
          ))}
        </>
      )}
      {browser?.failed && <p>{t("tree3d.catalogueUnavailable")}</p>}
      {branch === tree.root ? (
        <div className="field-tree-art">
          {treeImage && <img src={treeImage} alt="" />}
          {children.filter(node => Object.hasOwn(KINGDOM_VIS, node.la)).map(node => (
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
          <h2>{labelOf(branch)}{branch.zh && <i lang="la">{branch.la}</i>}
            {branch.hasCatalog && <small> · {rankLabel(branch.rank)}</small>}
          </h2>
        </>
      )}
      {(branch !== tree.root || branch.got > 0) && (
        <p>
          {t("tree3d.statGot", { count: branch.got })}
          {branch.hasCatalog && <> · {collectionSummary(branch)}</>}
          {branch.got > collected.length && t("tree3d.sheetCap", { shown: collected.length })}
        </p>
      )}
      <div className="field-tree-faces">
        {collected.map(record => (
          <button type="button" key={record.track + record.id} onClick={() => onOpenEntry(record)}>
            {record.coverDisplayUrl && <img src={record.coverDisplayUrl} alt="" loading="lazy" />}
            {recordName(record)}
            {isDomestic(record) && <small>{t("listTag.domesticated")}</small>}
          </button>
        ))}
      </div>
      {children.filter(node => branch !== tree.root || !Object.hasOwn(KINGDOM_VIS, node.la)).map(node => (
        <button className="field-tree-branch" type="button" key={node.id} onClick={() => onFocusChange(node.id)}>
          <span>{labelOf(node)} {node.zh && <i lang="la">{node.la}</i>}
            {node.hasCatalog && <> · {rankLabel(node.rank)}</>}
          </span>
          {node.got > 0 && <small>{t("tree3d.gotCount", { count: node.got })}</small>}
          <FieldIcon name="next" size={16} />
        </button>
      ))}
      {browser?.current && browser.current.next!==null && (
        <button type="button" className="field-tree-branch" onClick={browser.more} disabled={browser.busy}>
          {browser.busy ? t("tree3d.growing") : t("tree3d.catalogueMore", {
            count: browser.current.node.childCount-browser.current.next,
          })}
        </button>
      )}
    </div>
  );
}
