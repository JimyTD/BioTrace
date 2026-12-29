import { CollectionReel } from "../../components/CollectionReel";
import type { ReactNode } from "react";
import { Glyph, GradeMark } from "./common";
import { serial, type Specimen } from "./data";
import "./collection.css";

type Props = {
  entries: Specimen[];
  showSpecies: (item: Specimen) => void;
  reduced: boolean;
  all: boolean;
  query: string;
  setQuery: (value: string) => void;
  doors?: ReactNode;
  storageKey?: string;
};

function Index({ entries, showSpecies, query, setQuery }: Pick<Props, "entries" | "showSpecies" | "query" | "setQuery">) {
  const keyword = query.trim().toLowerCase();
  const hits = entries.filter(item =>
    [item.name, item.scientific, item.family, item.order, item.grade].some(value => value.toLowerCase().includes(keyword)));
  return (
    <div className="fa-index">
      <input type="search" className="input" value={query} onChange={event => setQuery(event.target.value)}
        placeholder="名称、学名或稀有度" aria-label="查找已收录物种" />
      {hits.map(item => (
        <button key={item.id} className="fa-record" onClick={() => showSpecies(item)}>
          <img src={item.photo} alt="" />
          <span><strong>{item.name}</strong><i lang="la">{item.scientific}</i></span>
          <GradeMark grade={item.grade} />
        </button>
      ))}
      {!hits.length && <p className="muted" role="status">没有匹配的物种</p>}
    </div>
  );
}

export function Collection({ entries, showSpecies, reduced, all, query, setQuery, doors, storageKey }: Props) {
  if (all) return <Index entries={entries} showSpecies={showSpecies} query={query} setQuery={setQuery} />;
  const returning = entries.filter(item => item.occurrences.length > 1);
  const total = entries.reduce((sum, item) => sum + item.occurrences.length, 0);
  return (
    <article className="fa-collection">
      <header>
        <h1>图鉴</h1>
        <span>收录 <strong>{entries.length}</strong> 种 <span>·</span> 遇见 <strong>{total}</strong> 次</span>
      </header>
      <CollectionReel items={entries} storageKey={storageKey ?? "bt_demo_field_album_v1"} reducedMotion={reduced}
        allHref="/collection/all" renderItem={(item, index) => (
          <button type="button" className={`fa-exhibit fa-grade-${item.grade}`} onClick={() => showSpecies(item)}>
            <span className="fa-exhibit-no">№ {serial(index + 1)}</span>
            <img src={item.photo} alt="" draggable={false} />
            <span className="fa-exhibit-caption">
              <strong>{item.name}</strong>
              <i lang="la">{item.scientific}</i>
              <GradeMark grade={item.grade}/>
            </span>
          </button>
        )}
      />
      {doors}
      {returning.length > 0 && <section className="fa-returning">
        <h2>再次遇见</h2>
        {returning.map(item => (
          <button key={item.id} className="fa-record" onClick={() => showSpecies(item)}>
            <img src={item.photo} alt="" draggable={false}/>
            <span>
              <strong>{item.name}</strong>
              <small>{item.place} · {item.date.slice(5)}</small>
            </span>
            <span className="fa-repeat">{item.occurrences.length} 次 <Glyph name="next" size={15}/></span>
          </button>
        ))}
      </section>}
    </article>
  );
}
