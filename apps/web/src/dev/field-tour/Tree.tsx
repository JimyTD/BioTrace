import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { t } from "@biotrace/messages";
import SpeciesTree3D from "../../components/SpeciesTree3D";
import { collectionTreeDoorUrl } from "../../themes/collectionAssets";
import { buildSpeciesTree, chainOf, collectEntries, labelOf, orderKids, type TreeCollectible } from "../../tree/treeModel";
import { Glyph } from "../field-album/common";
import type { Specimen } from "../field-album/data";
import { isPet } from "./model";
import "./tree.css";

type TreeProps = {
  entries: Specimen[];
  openSpecies: (id: string) => void;
  openPets: () => void;
};

const paths: Record<string, [string, string?, string?, string?]> = {
  bird: ["Passeriformes", "Pycnonotidae", "Pycnonotus", "Pycnonotus jocosus"],
  butterfly: ["Lepidoptera", "Nymphalidae"],
  dragonfly: ["Odonata", "Libellulidae", "Crocothemis", "Crocothemis servilia"],
  squirrel: ["Rodentia", "Sciuridae"],
  mushroom: ["Agaricales"],
  dog: ["Carnivora", "Canidae", "Canis", "Canis lupus"],
  cat: ["Carnivora", "Felidae", "Felis", "Felis catus"],
};

function taxon(latin?: string, chinese?: string) {
  return { name_la: latin ?? null, name_zh: chinese || null };
}

function collectible(item: Specimen): TreeCollectible {
  const [order, family, genus, species] = paths[item.id] ?? [];
  return {
    id: item.id,
    track: isPet(item) ? "pet" : "wild",
    taxonKey: species ?? item.scientific,
    commonName: item.name,
    scientificName: item.scientific,
    coverDisplayUrl: item.photo,
    taxonomy: {
      kingdom: taxon(), phylum: taxon(), class: taxon(),
      order: taxon(order, item.order), family: taxon(family, item.family),
      genus: taxon(genus), species: taxon(species, item.name),
    },
  };
}

function BranchIndex({ records, focusId, focus, openSpecies, openPets }: Pick<TreeProps, "openSpecies" | "openPets"> & {
  records: TreeCollectible[];
  focusId: string | null;
  focus: (id: string | null) => void;
}) {
  const tree = useMemo(() => buildSpeciesTree(records), [records]);
  const branch = tree.byId.get(focusId ?? "") ?? tree.root;
  const collected = collectEntries(branch);
  const children = orderKids(branch.ch).sort((left, right) => right.got - left.got);
  const atRoot = branch === tree.root;
  return (
    <div key={branch.id} className="ft-branches">
      {atRoot ? (
        <div className="ft-branches-art">
          <img src={collectionTreeDoorUrl("clear") ?? undefined} alt="" />
          {children.map(node => (
            <button type="button" key={node.id} data-kingdom={node.la} onClick={() => focus(node.id)}>
              {labelOf(node)}{node.got > 0 && <sup>{node.got}</sup>}
            </button>
          ))}
        </div>
      ) : (
        <>
          <nav aria-label="分类路径">
            <button type="button" onClick={() => focus(null)}>{t("tree3d.crumbRoot")}</button>
            {chainOf(branch).slice(0, -1).map(ancestor => (
              <button type="button" key={ancestor.id} onClick={() => focus(ancestor.id)}>{labelOf(ancestor)}</button>
            ))}
          </nav>
          <h2>{labelOf(branch)}{branch.zh && <i>{branch.la}</i>}</h2>
        </>
      )}
      {!atRoot || collected.length > 0 ? <div className="ft-branches-count">
        <strong>已收录 {collected.length} 项</strong>
        {collected.some(record => record.track === "pet") &&
          <button type="button" onClick={openPets}>{t("collection.petsTitle")}<Glyph name="next" size={15} /></button>}
      </div> : null}
      <div className="ft-branches-faces">
        {collected.map(record => (
          <button type="button" key={record.id} onClick={() => openSpecies(record.id)}>
            <img src={record.coverDisplayUrl ?? undefined} alt="" />
            {record.commonName}
          </button>
        ))}
      </div>
      {!atRoot && children.map(node => (
        <button className="ft-branch" type="button" key={node.id} onClick={() => focus(node.id)}>
          <span>{labelOf(node)} {node.zh && <i>{node.la}</i>}</span>
          {node.got > 0 && <small>{node.got} 项</small>}<Glyph name="next" size={16} />
        </button>
      ))}
    </div>
  );
}

export function Tree({ entries, openSpecies, openPets }: TreeProps) {
  const host = useRef<HTMLDivElement>(null);
  const [focusId, focus] = useState<string | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [indexed, setIndexed] = useState(false);
  const records = useMemo(() => entries.map(collectible), [entries]);
  useLayoutEffect(() => {
    const container = host.current!;
    const fallback = () => setAvailable(false);
    setAvailable(Boolean(window.WebGL2RenderingContext) && !container.closest(".fa-reduced"));
    container.addEventListener("webglcontextcreationerror", fallback, true);
    return () => container.removeEventListener("webglcontextcreationerror", fallback, true);
  }, []);
  const scene = available && !indexed;
  return (
    <div ref={host} className="ft-tree">
      {available === null ? null : scene ? (
        <SpeciesTree3D entries={records} focusId={focusId} onFocusChange={focus}
          onOpenEntry={entry => openSpecies(entry.id)} />
      ) : (
        <BranchIndex records={records} focusId={focusId} focus={focus} openSpecies={openSpecies} openPets={openPets} />
      )}
      {available && (
        <button className="ft-tree-switch" type="button" onClick={() => setIndexed(!indexed)}>
          <Glyph name={scene ? "grid" : "reset"} size={15} />{scene ? "分类索引" : "回到树上"}
        </button>
      )}
    </div>
  );
}
