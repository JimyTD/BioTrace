import { useCallback, useEffect, useState } from "react";
import { t } from "@biotrace/messages";
import { PrintStage } from "../../components/clear-print/PrintStage";
import { finish } from "../../components/clear-print/paper";
import { SoundIcon } from "../../components/clear-print/Icons";
import { playFeedback, stopFeedback } from "../../components/clear-print/feedback";
import { Detail } from "../field-album/Detail";
import { Glyph } from "../field-album/common";
import { isPet, type FieldPhoto } from "./model";
import type { Session } from "./session";
import { Sheet, Confirm } from "./ui";

type Props = {
  item: FieldPhoto;
  session: Session;
  reduced: boolean;
  zoom: () => void;
  go: (path: string) => void;
  replace: (path: string) => void;
};

function Develop({ item, session, reduced, replace, identify }: Props & { identify: () => void }) {
  const [phase, setPhase] = useState<"sealed" | "revealing" | "open">("sealed");
  const done = useCallback(() => setPhase("open"), []);
  useEffect(() => stopFeedback, []);
  function develop() {
    if (phase !== "sealed") return;
    if (session.audio) playFeedback(reduced ? undefined : finish[item.grade].duration * .85);
    setPhase(reduced ? "open" : "revealing");
  }
  function take() {
    session.collect(item);
    replace("/collection");
  }
  return (
    <section className="fa-develop">
      <button className="fa-sound" aria-pressed={session.audio} aria-label={t("settle.sound")}
        onClick={() => { stopFeedback(); session.setAudio(!session.audio); }}>
        <SoundIcon enabled={session.audio}/>
      </button>
      <div className="fa-develop-holder">
        <PrintStage phase={phase} name={item.name} scientific={item.scientific} mark={{ when: item.date, where: item.place }}
          rarity={item.grade} photoUrl={item.photo} develop={develop} onRevealed={done} reduced={reduced}/>
      </div>
      <div className="fa-develop-cta">
        <p role="status">{phase === "sealed" ? t("settle.paperHint") : phase === "revealing" ?
          t("settle.opening") : t(`rarity.${item.grade}`)}</p>
        <button className="btn" disabled={phase === "revealing"} onClick={phase === "open" ? take : develop}>
          {phase === "open" ? "收进图鉴" : t("settle.develop")}
        </button>
        {phase === "open" && <>
          <p className="ft-reveal-copy">{item.blurb}</p>
          {item.author === "我" && <button className="ft-action" onClick={identify}>补充线索，重新识别</button>}
        </>}
      </div>
    </section>
  );
}

export function Observation(props: Props) {
  const { item, session, zoom, go, replace } = props;
  const [panel, setPanel] = useState<"delete" | "identify" | null>(null);
  const [clue, setClue] = useState(item.clue ?? "");
  const mine = item.author === "我";
  const actions = (
    <div className="ft-record-tools">
      <div className="ft-line"><strong>拍摄地点</strong>
        <button onClick={() => go("/map/" + item.uid)}><Glyph name="pin" size={15}/>{item.place || "在地图上查看"}</button>
      </div>
      {item.lat !== null && item.lng !== null &&
        <small>{item.lat.toFixed(5)}° N　{item.lng.toFixed(5)}° E</small>}
      <div className="ft-pair">
        <button className="btn secondary" onClick={() => go("/pin/" + item.uid)}>{item.lat === null ? "标注地点" : "更改地点"}</button>
        <button className="btn secondary" onClick={() => go("/trips/" + item.tripId)}>查看旅途</button>
      </div>
      {item.clue && <p>线索 · {item.clue}</p>}
      {mine && <div className="ft-line">
        <button onClick={() => setPanel("identify")}>重新识别</button>
        <button className="ft-danger" onClick={() => setPanel("delete")}>删除照片</button>
      </div>}
    </div>
  );

  return (
    <>
      {item.status === "pending" ?
        <Develop {...props} identify={() => setPanel("identify")} /> :
        item.status === "collected" ?
          <Detail item={item} zoom={zoom} author={item.author === "我" ? session.profile.name : item.author}
            cardLabel={isPet(item) ? "查看宠物卡" : "查看物种卡"}
            showSpecies={() => go((isPet(item) ? "/pets/" : "/species/") + item.id)} actions={actions}/> :
          <article className="ft-state">
            <button className="ft-state-photo" onClick={zoom}><img alt="查看照片" src={item.photo}/></button>
            {item.status === "analyzing" ? <p role="status">正在识别样片…</p> : <>
              <h1>{item.status === "failed" ? "识别未完成" : item.name}</h1>
              <p>{item.status === "failed" ? "这次没有取得结果。可以补充线索，再试一次。" : "留影 · 这张风景照保存在旅途里，不参与图鉴收录。"}</p>
              {actions}
            </>}
          </article>}
      {panel === "identify" && <Sheet title="补充观察线索" close={() => setPanel(null)}>
        <form onSubmit={event => {
          event.preventDefault();
          if (!clue.trim()) return;
          session.identify(item, clue.trim());
          setPanel(null);
        }}>
          <p className="ft-note">演示会重新播放识别过程，使用样片的预设结果。</p>
          <textarea className="textarea" rows={4} maxLength={160} value={clue} aria-label="观察线索"
            placeholder="例如，在水塘边的芦苇上看见的…" onChange={event => setClue(event.target.value)}/>
          <button className="btn ft-full" disabled={!clue.trim()}>重新识别</button>
        </form>
      </Sheet>}
      {panel === "delete" && <Confirm action="删除照片" text="这张照片会从本次演示的相册、地图和图鉴中移除。重置后可以恢复。"
        close={() => setPanel(null)} accept={() => { session.remove(item.uid); replace("/trips/" + item.tripId); }} />}
    </>
  );
}
