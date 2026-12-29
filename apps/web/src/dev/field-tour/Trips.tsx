import { useContext, useLayoutEffect, useState, type MutableRefObject } from "react";
import { OpenBookCloseContext } from "../../components/TripBookLayer";
import TripDisplayDialog from "../../components/TripDisplayDialog";
import { Engraving } from "../../components/clear-print/Engraving";
import { Glyph, GradeMark } from "../field-album/common";
import { serial, type Specimen } from "../field-album/data";
import { samples, type Volume, type FieldPhoto } from "./model";
import type { Session } from "./session";
import { Confirm, Sheet, SymbolIcon } from "./ui";
import "../field-album/album.css";
import "./trips.css";

type AlbumProps = {
  session: Session;
  trip: Volume;
  close: MutableRefObject<(() => void) | null>;
  manage: () => void;
  open: (item: FieldPhoto, node: HTMLButtonElement) => void;
};

export function Album({ session, trip, close, manage, open }: AlbumProps) {
  const flip = useContext(OpenBookCloseContext);
  useLayoutEffect(() => {
    close.current = flip;
    return () => { close.current = null; };
  }, [close, flip]);
  const [panel, setPanel] = useState<"cover" | "add" | null>(null);
  const rows = session.photos.filter(row => row.tripId === trip.id);
  const { wide, setWide } = session;
  const meta = [trip.placeSummary, trip.dateSummary].filter(Boolean).join("   /   ");
  return (
    <article className="fa-album ft-album">
      <header className={`fa-cover${trip.coverDisplayUrl ? "" : " ft-no-cover"}`}>
        {trip.coverDisplayUrl && <img src={trip.coverDisplayUrl} alt="" />}
        <div>
          <h1>{trip.title}</h1>
          <p>{meta && <Glyph name="pin" size={14}/>}{meta || "从第一张照片开始"}</p>
        </div>
        <div className="ft-album-tools">
          <button onClick={() => setPanel("cover")}>封面</button>
          <button onClick={manage}>管理</button>
        </div>
      </header>
      <div className="fa-album-head">
        <div><h2>相册</h2><span>{rows.length} 张照片</span></div>
        <div>
          <button aria-label={wide ? "切换双列" : "切换单列"} onClick={() => setWide(!wide)}>
            <Glyph name={wide ? "grid" : "single"} size={18}/>
          </button>
          <button className="ft-add-image" onClick={() => setPanel("add")}><SymbolIcon name="add" size={16}/>添加照片</button>
        </div>
      </div>
      {!rows.length && <div className="ft-blank">
        <SymbolIcon name="picture" size={38}/>
        <h2>册页还空着</h2><p>选一张演示照片，记录第一次相遇。</p>
        <button className="btn" onClick={() => setPanel("add")}>选择照片</button>
      </div>}
      <ol className={`fa-prints${wide ? " wide" : ""}`}>
        {rows.map((photo, index) => {
          const waiting = photo.status === "pending";
          const state = { pending: "待显影", collected: photo.name, failed: "识别失败", keepsake: "留影", analyzing: "正在识别…" }[photo.status];
          return <li key={photo.uid}>
            <button className={`fa-tile ${photo.status}`} onClick={event => open(photo, event.currentTarget)}
              aria-label={state} disabled={photo.status === "analyzing"}>
              <span className="fa-tile-image">
                {waiting ? <Engraving /> : <img src={photo.photo} alt="" data-uid={photo.uid} draggable={false}/>}
              </span>
              <span className="fa-print-label">
                <strong>{state}</strong>
                {photo.status === "collected" ? <GradeMark grade={photo.grade} /> : <Glyph name={photo.status === "failed" ? "reset" : "next"} size={17}/>}
              </span>
              <span className="fa-print-mark">
                <span>{photo.date.slice(5)}<span>{photo.author === "我" ? photo.time : photo.author}</span></span>
                <span>№ {serial(index + 1)}</span>
              </span>
            </button>
          </li>;
        })}
      </ol>
      {panel === "cover" && <TripDisplayDialog photos={Array.from(new Set(rows.map(photo => photo.photo)))}
        initial={{ pinned: session.pinned === trip.id, cover: session.covers[trip.id] ?? null }}
        hint="只改变这次演示的书架，刷新后恢复原样。"
        onSave={(pinned, cover) => session.setDisplay(trip.id, pinned, cover)} onDismiss={() => setPanel(null)} />}
      {panel === "add" && <PhotoPicker onAdd={(items, clue) => {
        session.upload(trip, items, clue);
        setPanel(null);
        document.querySelector(".trip-book-pages")?.scrollTo(0,0);
      }} close={() => setPanel(null)}/>}
    </article>
  );
}

function PhotoPicker({ close, onAdd }: { close: () => void; onAdd: (items: Specimen[], clue: string) => void }) {
  const [camera, setCamera] = useState(false);
  const [shot, setShot] = useState(0);
  const [choice, setChoice] = useState<Specimen[]>([]);
  const [clue, setClue] = useState("");
  const [flash, setFlash] = useState(false);
  return (
    <Sheet title="添加照片" close={close}>
      <div className="ft-switch">
        <button aria-pressed={!camera} onClick={() => setCamera(false)}><SymbolIcon name="picture" size={17}/>选取样片</button>
        <button aria-pressed={camera} onClick={() => setCamera(true)}><SymbolIcon name="camera" size={17}/>模拟拍摄</button>
      </div>
      {camera ? (
        <div className={`ft-camera${flash ? " snapped" : ""}`} onAnimationEnd={() => setFlash(false)}>
          <img src={samples[shot].photo} alt="取景预览"/>
          <button aria-label="更换取景" onClick={() => setShot((shot+1) % samples.length)}><Glyph name="reset"/></button>
          <button aria-label="快门" onClick={() => { setChoice([samples[shot]]); setFlash(true); }} />
        </div>
      ) : (
        <div className="ft-library">
          {samples.map((photo, index) => <button key={photo.id} aria-pressed={choice.includes(photo)}
            aria-label={`样片 ${index + 1}`} onClick={() => {
              setChoice(choice.includes(photo) ? choice.filter(item => item !== photo) : [...choice, photo]);
            }}>
              <img src={photo.photo} alt="" />
              {choice.includes(photo) && <span>{choice.indexOf(photo)+1}</span>}
            </button>)}
        </div>
      )}
      <p className="ft-note">只用本地样片模拟识别，不调用相机或上传文件。</p>
      {choice.length === 1 && <input className="input" aria-label="补充线索" placeholder="补充观察线索（选填）"
        maxLength={160} value={clue} onChange={event => setClue(event.target.value)}/>}
      <button className="btn ft-full" disabled={!choice.length} onClick={() => onAdd(choice, choice.length === 1 ? clue.trim() : "")}>
        {choice.length ? `添加 ${choice.length} 张并识别` : camera ? "请先按下快门" : "选择照片"}
      </button>
    </Sheet>
  );
}

export function Manage({ trip, session, home, notify }: {
  trip: Volume; session: Session; home: () => void; notify: (text: string) => void;
}) {
  const [title, setTitle] = useState(trip.title);
  const [manual, setManual] = useState(!!trip.manual);
  const [date, setDate] = useState(trip.dateSummary ?? "");
  const [place, setPlace] = useState(trip.placeSummary ?? "");
  const [confirm, setConfirm] = useState<string | null>(null);
  const remove = trip.isAdmin ? "删除旅途" : "退出旅途";
  return (
    <article className="ft-manage">
      <section>
        <h2>旅途信息</h2>
        <label className="ft-field">旅途名称
          <input className="input" maxLength={120} value={title} onChange={event => setTitle(event.target.value)}/>
        </label>
        <label className="ft-line">手动编辑时间和地点<input type="checkbox" checked={manual} onChange={event => setManual(event.target.checked)}/></label>
        {manual && <div className="ft-custom">
          <label className="ft-field">日期<input className="input" value={date} onChange={event => setDate(event.target.value)}/></label>
          <label className="ft-field">地点<input className="input" value={place} onChange={event => setPlace(event.target.value)}/></label>
        </div>}
        <button className="btn ft-full" disabled={!title.trim()} onClick={() => {
          session.patchBook(trip.id, { title: title.trim(), manual, dateSummary: date.trim(), placeSummary: place.trim() });
          notify("旅途信息已保存");
        }}>保存</button>
      </section>
      <section>
        <h2>同行人 <small>{trip.members.length + 1} 人</small></h2>
        {trip.isAdmin && <>
          <label className="ft-line">允许通过共享码加入<input type="checkbox" checked={!!trip.allowJoin}
            onChange={event => session.patchBook(trip.id, { allowJoin: event.target.checked })}/></label>
          {trip.allowJoin && <div className="ft-line ft-invite">
            <span>演示共享码</span><strong>{trip.inviteCode}</strong>
            <button onClick={async () => {
              try { await navigator.clipboard.writeText(trip.inviteCode!); notify("已复制演示码"); }
              catch { notify("可长按演示码手动复制"); }
            }}>复制</button>
          </div>}
        </>}
        {[session.profile.name, ...trip.members].map((member, index) => (
          <div className="ft-line" key={index}>
            <span className="ft-member"><b>{member[0]}</b>{member}{index === 0 && "（我）"}</span>
            {index === (trip.isAdmin ? 0 : 1) ? <small>管理员</small> :
              trip.isAdmin && <button onClick={() => setConfirm(member)}>移除</button>}
          </div>
        ))}
      </section>
      <button className="ft-danger" onClick={() => setConfirm(remove)}>{remove}</button>
      {confirm && <Confirm action={confirm === remove ? remove : "移除同行人"} close={() => setConfirm(null)}
        text={confirm === remove ? "本次预览将移除这本影集及其中的样片。重置后可恢复。" : `从演示旅途中移除${confirm}？`}
        accept={() => {
          if (confirm === remove) { session.dropBook(trip.id); home(); }
          else { session.patchBook(trip.id, { members: trip.members.filter(member => member !== confirm) }); setConfirm(null); }
        }}/>}
    </article>
  );
}
