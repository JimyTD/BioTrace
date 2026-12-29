import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { setMessageVoice, t } from "@biotrace/messages";
import type { SettleStagePhase } from "../../themes/slots";
import { PreviousStage } from "./PreviousStage";
import { SoundIcon, ApertureIcon } from "../../components/clear-print/Icons";
import { PrintStage } from "../../components/clear-print/PrintStage";
import { finish, grades, type Grade } from "../../components/clear-print/paper";
import { LeafShadow } from "../../components/clear-print/Engraving";
import { playFeedback, stopFeedback } from "../../components/clear-print/feedback";
import "../../themes/clear.css";
import "./previous.css";
import "./studio.css";
import "../../components/clear-print/stock.css";
import "../../components/clear-print/motion.css";

const samples = [
  { id: "dragonfly", name: "红蜻", scientific: "Crocothemis servilia", when: "08.14", where: "白云山" },
  { id: "butterfly", name: "眼蝶", scientific: "Satyrinae", when: "06.02", where: "天目山" },
  { id: "squirrel", name: "松鼠", scientific: "Sciuridae", when: "05.21", where: "植物园" },
  { id: "bird", name: "红耳鹎", scientific: "Pycnonotus jocosus", when: "08.14", where: "白云山" },
  { id: "mushroom", name: "伞菌", scientific: "Agaricales", when: "09.27", where: "溪谷步道" },
].map(sample => ({ ...sample, url: `/themes/_demo/demo-photo-${sample.id}.jpg` }));

setMessageVoice("clear");
const materials: Record<Grade, string> = {
  N: "哑光", R: "光面", SR: "星银", SSR: "烫金", UR: "赤铜", LR: "珠母", XR: "镭射",
};
const params = new URLSearchParams(location.search);
const media = matchMedia("(prefers-reduced-motion: reduce)");
const isReduced = () => media.matches || params.get("motion") === "reduce";

function Studio() {
  const [proposed, setProposed] = useState(params.get("view") !== "current");
  const [sound, setSound] = useState(true);
  const [reduced, setReduced] = useState(isReduced);
  const [sample, setSample] = useState(samples.find(item => item.id === params.get("photo")) ?? samples[0]);
  const [grade, setGrade] = useState<Grade>(grades.find(value => value === params.get("rarity")) ?? "XR");
  const [phase, setPhase] = useState<SettleStagePhase>(params.get("phase") === "open" ? "open" : "sealed");
  const [take, setTake] = useState(0);
  const done = useCallback(() => setPhase("open"), []);
  const playing = phase === "revealing";

  useEffect(() => {
    const change = () => setReduced(isReduced());
    media.addEventListener("change", change);
    return () => {
      media.removeEventListener("change", change);
      stopFeedback();
    };
  }, []);


  function reveal(nextGrade = grade, newTake = false) {
    if (playing && !newTake) return;
    if (newTake || phase === "open") setTake(value => value + 1);
    stopFeedback();
    if (sound && proposed) playFeedback(reduced ? undefined : finish[nextGrade].duration * .85);
    setPhase(reduced && proposed ? "open" : "revealing");
  }

  function reset(nextView = proposed) {
    stopFeedback();
    setProposed(nextView);
    setTake(value => value + 1);
    setPhase("sealed");
  }

  const props = {
    phase, rarity: grade, photoUrl: sample.url, photoAlt: phase === "open" ? sample.name : "",
    mark: { when: sample.when, where: sample.where }, onRevealed: done,
  };
  return (
    <main className={`studio${reduced ? " reduced" : ""}`}>
      <div className="light" aria-hidden="true"><LeafShadow/><LeafShadow/></div>
      <header>
        <h1><span className="film-logo"/>{t("app.name")}<small>本地预览</small></h1>
        <div className="tools">
          <div className="versions" role="group" aria-label="开包舞台">
            <button aria-pressed={!proposed} onClick={() => proposed && reset(false)}>旧版</button>
            <button aria-pressed={proposed} onClick={() => !proposed && reset(true)}>新版</button>
          </div>
          <button className="sound" disabled={!proposed} title={proposed ? "开关音效" : "旧版无音效"}
            aria-label={t("settle.sound")} aria-pressed={sound && proposed} onClick={() => {
              if (sound) stopFeedback();
              setSound(!sound);
            }}><SoundIcon enabled={sound && proposed}/></button>
        </div>
      </header>
      <section className="desk" aria-label="相纸显影">
        <div className="stage">
          {proposed ?
            <PrintStage key={take} {...props} name={sample.name} scientific={sample.scientific} reduced={reduced} develop={() => reveal()}/> :
            <div className="current"><PreviousStage key={take} {...props} /></div>}
        </div>
        <div className="controls">
          <div className="cue" role="status">
            {playing ? t("settle.opening") : phase === "open" ?
              (proposed ? reduced ? t(`rarity.${grade}`) : t("settle.tiltHint") : sample.name + " · " + t(`rarity.${grade}`)) :
              (proposed ? t("settle.paperHint") : t("settle.lede"))}
          </div>
          <div className="action-bar">
            <button className="develop" disabled={playing} onClick={() => reveal()}>
              {phase === "open" ? (
                <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
                  <path d="M3 10A9 9 0 1 1 5 18M3 4V10H9"/>
                </svg>
              ) : <ApertureIcon />}
              {phase === "open" ? "再看一次" : proposed ? t("settle.develop") : t("settle.open")}
            </button>
            {phase !== "sealed" && <button className="reset" onClick={() => reset()}>复位</button>}
          </div>
        </div>
      </section>
      <footer>
        <div className="tray">
          <div className="photos" role="group" aria-label="示例照片">
            {samples.map(item => (
              <button key={item.id} title={item.name} aria-pressed={sample === item} onClick={() => {
                setSample(item);
                if (phase === "sealed") reset();
                else reveal(grade, true);
              }}><img src={item.url} alt={item.name} draggable={false}/></button>
            ))}
          </div>
          <div className="grades" role="group" aria-label="模拟稀有度">
            {grades.map(value =>
              <button key={value} aria-pressed={grade === value} title={t(`rarity.${value}`) + (proposed ? " · " + materials[value] : "")}
                onClick={() => {
                  setGrade(value);
                  reveal(value, true);
                }}>{value}</button>
            )}
          </div>
        </div>
      </footer>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Studio/>);
