import { useState } from "react";
import { Engraving } from "../../components/clear-print/Engraving";
import { GradeMark, Glyph } from "./common";
import { album, cover, pendingId, serial, trip, type Specimen } from "./data";
import "./album.css";

type Props = {
  collected: boolean;
  wide: boolean;
  setWide: (value: boolean) => void;
  open: (item: Specimen, node: HTMLButtonElement) => void;
};

export function Album({ collected, wide, setWide, open }: Props) {
  const [expanded, setExpanded] = useState(false);
  return (
    <article className="fa-album">
      <header className="fa-cover">
        <img src={cover} alt="" />
        <div>
          <h1>{trip}</h1>
          <p><Glyph name="pin" size={14} />四川 · 阿坝<span />2026.09.17 – 09.18</p>
        </div>
      </header>
      <div className="fa-album-head">
        <div><h2>相册</h2><span>{album.length} 张照片</span></div>
        <div role="group" aria-label="照片排布">
          <button aria-label="双列排列" aria-pressed={!wide} onClick={() => setWide(false)}><Glyph name="grid" size={18}/></button>
          <button aria-label="单列排列" aria-pressed={wide} onClick={() => setWide(true)}><Glyph name="single" size={18}/></button>
        </div>
      </div>
      <ol className={`fa-prints${wide ? " wide" : ""}`}>
        {album.map((item, index) => {
          const sealed = item.id === pendingId && !collected;
          return (
            <li key={item.id}>
              <button className={`fa-tile${sealed ? " pending" : ""}`} onClick={event => open(item, event.currentTarget)}
                aria-label={sealed ? "待显影，轻触显影" : `${item.name}，查看照片详情`}>
                <span className="fa-tile-image">
                  {sealed ? <Engraving /> : <img data-specimen={item.id} src={item.photo} alt="" draggable={false} />}
                </span>
                <span className="fa-print-label">
                  <strong>{sealed ? "待显影" : item.name}</strong>
                  {sealed ? <Glyph name="next" size={18}/> : <GradeMark grade={item.grade}/>}
                </span>
                <span className="fa-print-mark">
                  <span>{item.date.slice(5)}<span>{item.time}</span></span>
                  <span>№ {serial(index + 1)}</span>
                </span>
              </button>
            </li>
          );
        })}
        {!wide && <li className="fa-endprint">
          <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <span className="fa-snail" />
            <strong>{expanded ? "收起记录" : "旅途记录"}</strong>
            {expanded ?
              <span>共 {album.length} 张 · 已收录 {album.length - Number(!collected)} 张<br/>历时 2 天</span> :
              <span>09.17 — 09.18</span>}
          </button>
        </li>}
      </ol>
    </article>
  );
}
