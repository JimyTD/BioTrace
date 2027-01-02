import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useMatch, useNavigate } from "react-router-dom";
import { useBackClose } from "../androidBack";
import { hasMessage, t, type MessageKey } from "@biotrace/messages";
import { taxonRankLabel } from "../taxonDisplay";
import { api, type Rarity } from "../api";
import { ListTag, ListTagRow } from "../components/ListTagRow";
import {
  buildSpeciesFuse,
  catalogDiversity,
  filterSpecies,
  indexSpecies,
  petToIndexRow,
  raritiesInEntries,
  sortSpecies,
  speciesEntryName,
  wildToIndexRow,
  type SpeciesIndexRow,
  type SpeciesSort,
} from "../speciesSearch";
import { restoreContentScroll, saveContentScroll } from "../scrollMemory";
import { hasDomesticatedTag } from "../petIdentity";

function rarityLabel(r: Rarity) {
  const key = `rarity.${r}`;
  return hasMessage(key) ? t(key as MessageKey) : r;
}

function entryName(entry: SpeciesIndexRow) {
  return speciesEntryName(entry, t("detail.unnamed"));
}

export default function CollectionSpeciesPage() {
  const navigate = useNavigate();
  const wildCardOpen = Boolean(useMatch({ path: "/collection/species/:id", end: true }));
  const petCardOpen = Boolean(useMatch("/collection/species/pet/:id"));
  const cardOpen = wildCardOpen || petCardOpen;
  useBackClose(() => navigate("/collection"), !cardOpen);
  const [rows, setRows] = useState<SpeciesIndexRow[]>([]);
  const [query, setQuery] = useState("");
  const [rarityFilter, setRarityFilter] = useState<string | null>(null);
  const [sort, setSort] = useState<SpeciesSort>("recent");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const scrollRestored = useRef(false);

  useEffect(() => {
    Promise.all([
      api.listCollection(),
      api.listPetCollection().catch(() => ({ entries: [] as const })),
    ])
      .then(([col, pets]) => {
        setRows([...col.entries.map(wildToIndexRow), ...pets.entries.map(petToIndexRow)]);
      })
      .catch((e) => setError(e instanceof Error ? e.message : t("collection.loadFailed")))
      .finally(() => setLoading(false));
  }, []);

  useLayoutEffect(() => {
    if (cardOpen) {
      scrollRestored.current = false;
      return;
    }
    if (loading) return;
    if (!scrollRestored.current) {
      restoreContentScroll("collection-species");
      scrollRestored.current = true;
    }
  }, [loading, cardOpen]);

  const indexed = useMemo(() => rows.map(indexSpecies), [rows]);
  const fuse = useMemo(() => (indexed.length ? buildSpeciesFuse(indexed) : null), [indexed]);
  const rarityChips = useMemo(() => raritiesInEntries(rows), [rows]);

  const visible = useMemo(() => {
    const byName = filterSpecies(indexed, fuse, query);
    const byRarity = rarityFilter ? byName.filter((e) => e.rarity === rarityFilter) : byName;
    return sortSpecies(byRarity, sort);
  }, [indexed, fuse, query, rarityFilter, sort]);

  const sorts: { id: SpeciesSort; label: string }[] = [
    { id: "recent", label: t("collection.speciesSortRecent") },
    { id: "rarity", label: t("collection.speciesSortRarity") },
    { id: "name", label: t("collection.speciesSortName") },
  ];
  const hasCatalog = rows.some(entry => entry.catalogTaxon);
  const diversity = catalogDiversity(visible);

  return (
    <div
      className={`stack page-collection-species${cardOpen ? " is-covered" : ""}`}
      {...(cardOpen ? { inert: true } : {})}
    >
      <header className="page-head me-sub-head">
        <Link className="text-link" to="/collection">
          ← {t("common.back")}
        </Link>
        <h1 className="page-title">{t("collection.speciesTitle")}</h1>
      </header>

      {loading ? <p className="muted">{t("app.loading")}</p> : null}
      {error ? <p className="error">{error}</p> : null}

      {!loading && rows.length === 0 ? (
        <p className="muted">{t("collection.empty")}</p>
      ) : null}

      {!loading && rows.length > 0 ? (
        <>
          <div className="species-toolbar">
            <input
              id="collection-species-q"
              type="search"
              aria-label={t("collection.speciesSearch")}
              className="input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("collection.speciesSearch")}
              autoComplete="off"
            />
            {rarityChips.length > 1 ? (
              <div className="species-chips">
                <button
                  type="button"
                  className={`species-chip${rarityFilter === null ? " is-on" : ""}`}
                  aria-pressed={rarityFilter === null}
                  onClick={() => setRarityFilter(null)}
                >
                  {t("collection.speciesFilterAll")}
                </button>
                {rarityChips.map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`species-chip${rarityFilter === r ? " is-on" : ""}`}
                    aria-pressed={rarityFilter === r}
                    onClick={() => setRarityFilter(rarityFilter === r ? null : r)}
                  >
                    {r}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="species-sort">
              <output className="field-only">
                {t(hasCatalog ? "tree3d.gotCount" : "collection.speciesCount", { count: visible.length })}
                {diversity && <> · {t("tree3d.diversity", diversity)}</>}
              </output>
              <select className="field-only" aria-label={t("collection.sortLabel")} value={sort} onChange={event => setSort(event.target.value as SpeciesSort)}>
                {sorts.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
              {sorts.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`species-sort-btn${sort === item.id ? " is-on" : ""}`}
                  aria-pressed={sort === item.id}
                  onClick={() => setSort(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          {visible.length === 0 ? (
            <p className="muted">{t("collection.speciesNoMatch")}</p>
          ) : (
            <div className="species-index">
              {visible.map((entry) => (
                <Link
                  key={entry.rowKey}
                  className="species-index-row"
                  to={entry.href}
                  onClick={() => saveContentScroll("collection-species")}
                >
                  {entry.coverDisplayUrl ? (
                    <img className="species-index-thumb" src={entry.coverDisplayUrl} loading="lazy" alt="" />
                  ) : (
                    <span className="species-index-thumb is-empty" />
                  )}
                  <span className="species-index-copy">
                    <strong>{entryName(entry)}</strong>
                    {entry.catalogTaxon || (entry.scientificName && entry.commonName) ? (
                      <span className="muted species-index-sci">
                        {[entry.catalogTaxon && taxonRankLabel(entry.catalogTaxon.rank), entry.commonName && entry.scientificName]
                          .filter(Boolean).join(" · ")}
                      </span>
                    ) : null}
                    <span className="species-index-marks">
                      {entry.rarity ? (
                        <span className={`rarity-badge rarity-${entry.rarity}`}>
                          {rarityLabel(entry.rarity)}
                        </span>
                      ) : null}
                      {hasDomesticatedTag(entry.tags) ? <ListTag tag="domesticated" /> : null}
                    </span>
                    <ListTagRow tags={entry.tags} except={["domesticated"]} />
                  </span>
                </Link>
              ))}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
