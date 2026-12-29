import { useState } from "react";
import { t } from "@biotrace/messages";
import { Collection } from "../field-album/Collection";
import { GradeMark, Glyph } from "../field-album/common";
import { grades } from "../../components/clear-print/paper";
import { collectionTreeDoorUrl } from "../../themes/collectionAssets";
import { SymbolIcon } from "./ui";
import { type Entry, isPet } from "./model";
import { type Session, reelKey } from "./session";
import "./library.css";

export type Filters = { query: string; grade: string; sort: "最近" | "稀有度" | "名称" };

export function Catalog({ entries, open, filters, change }: {
  entries: Entry[]; open: (id: string) => void; filters: Filters; change: (next: Filters) => void;
}) {
  const { query, grade, sort } = filters;
  const hits = entries.filter(item => (!grade || item.grade === grade) &&
    [item.name, item.scientific, item.order, item.family, item.grade].join(" ").toLowerCase().includes(query.toLowerCase().trim()));
  if (sort === "名称") hits.sort((first, second) => first.name.localeCompare(second.name,"zh"));
  if (sort === "稀有度") hits.sort((first, second) => grades.indexOf(second.grade)-grades.indexOf(first.grade));
  if (sort === "最近") hits.sort((first, second) => second.date.localeCompare(first.date) || second.time.localeCompare(first.time));
  return (
    <section className="fa-index">
      <input type="search" className="input" placeholder="按名称、学名或类群查找" aria-label="查找物种"
        value={query} onChange={event => change({ ...filters, query: event.target.value })}/>
      <div className="ft-filters" role="group" aria-label="稀有度筛选">
        {["", ...grades.filter(value => entries.some(entry => entry.grade === value))].map(value =>
          <button key={value} aria-pressed={grade === value} onClick={() => change({ ...filters, grade: value })}>{value || "全部"}</button>)}
      </div>
      <div className="ft-sort">
        <span>{hits.length} 种</span>
        <select value={sort} aria-label="排序" onChange={event => change({ ...filters, sort: event.target.value as Filters["sort"] })}>
          {["最近", "稀有度", "名称"].map(value => <option key={value} value={value}>按{value}排序</option>)}
        </select>
      </div>
      {hits.map(item => <button key={item.id} className="fa-record" onClick={() => open(item.id)}>
        <img src={item.photo} alt=""/>
        <span><strong>{item.name}</strong><i>{item.scientific}</i></span>
        <GradeMark grade={item.grade}/>
      </button>)}
      {!hits.length && <p className="ft-note">没有匹配的收录。试试其他名称或切回全部。</p>}
    </section>
  );
}

export function Library({ session, reduced, open, go }: {
  session: Session; reduced: boolean; open: (id: string) => void; go: (path: string) => void;
}) {
  const [query, setQuery] = useState("");
  const { entries, fresh, pets } = session;
  const newest = entries.find(item => item.id === fresh);
  const kingdoms = new Set(entries.map(item => item.id === "mushroom" ? "fungi" : "animals")).size;
  const doors = (
    <div className="ft-doors">
      <button onClick={() => go("/pets")}>
        <span className="ft-paw">{pets.length ? <img src={pets[0].photo} alt="" /> : <SymbolIcon name="paw"/>}</span>
        <span><strong>宠物</strong><small>已收录 {pets.length} 种</small></span>
        <SymbolIcon name="chevron" size={16}/>
      </button>
      <button onClick={() => go("/tree")}>
        <img src={collectionTreeDoorUrl("clear") ?? undefined} alt="" />
        <span><strong>物种树</strong><small>点亮 {kingdoms} 界</small></span>
        <SymbolIcon name="chevron" size={16}/>
      </button>
    </div>
  );
  return (
    <>
      {newest && <button className="fa-saved" onClick={() => open(newest.id)}>
        <Glyph name="check" size={17}/>{newest.name}已收录 <span>查看{isPet(newest) ? "宠物" : "物种"}卡<Glyph name="next" size={15}/></span>
      </button>}
      <Collection entries={entries} showSpecies={item => open(item.id)} all={false} reduced={reduced}
        query={query} setQuery={setQuery} storageKey={reelKey} doors={doors}/>
      {!entries.length && <div className="ft-blank"><button className="btn" onClick={() => go("/")}>{t("nav.trips")}</button></div>}
    </>
  );
}
