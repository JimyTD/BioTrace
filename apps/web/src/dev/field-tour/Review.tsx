import { useState } from "react";
import { Glyph } from "../field-album/common";
import { Sheet } from "./ui";
import { isPet } from "./model";
import type { Session, Scene } from "./session";

type Target = [string, string | undefined];

export function Review({ session, reduced, toggle, jump, restart }: {
  session: Session;
  reduced: boolean;
  toggle: () => void;
  jump: (path: string) => void;
  restart: (scene: Scene, path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reset, setReset] = useState<Scene | null>(null);
  const book = session.trips[0];
  const photo = session.photos.find(row => row.status === "collected");
  const pending = session.photos.find(row => row.status === "pending");
  const wild = session.entries.find(item => !isPet(item));
  const groups: [string, Target[]][] = [
    ["开始", [["登录","/login"], ["注册","/register"], ["引导","/intro"], ["下载","/download"]]],
    ["旅途", [["书架","/"], ["相册", book && "/trips/" + book.id], ["管理",book && "/manage/" + book.id],
      ["照片详情",photo && "/photo/" + photo.uid], ["显影",pending && "/photo/" + pending.uid]]],
    ["足迹", [["地图","/map"],["标注位置",photo && "/pin/" + photo.uid]]],
    ["图鉴", [["走片","/collection"],["全部收录","/collection/all"],["物种卡",wild && "/species/" + wild.id],
      ["宠物","/pets"],["宠物卡",session.pets[0] && "/pets/" + session.pets[0].id],["物种树","/tree"]]],
    ["我的", [["个人中心","/me"],["编辑资料","/me/profile"],["账号安全","/me/security"],
      ["识图设置","/me/identify"],["外观","/me/appearance"],["关于","/me/about"]]],
    ["状态", [["加载与重试","/offline"],["版本更新","/update"]]],
  ];

  function close() {
    setOpen(false);
    setReset(null);
  }

  return (
    <>
      <button type="button" className="ft-preview" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        预览 <Glyph name="down" size={15}/>
      </button>
      {open && <Sheet title="随行影集 · 本地预览" close={close}>
        <p className="ft-note">样片、地点与识别结果仅供演示。所有修改在刷新后清空。</p>
        <div className="ft-jumps">
          {groups.map(([name, links]) => (
            <div key={name}>
              <strong>{name}</strong>
              <div>{links.map(([label, path]) => (
                <button key={label} disabled={!path} onClick={() => { if (path) { close(); jump(path); } }}>{label}</button>
              ))}</div>
            </div>
          ))}
        </div>
        <label className="ft-line">减少动态效果<input type="checkbox" checked={reduced} onChange={toggle}/></label>
        <div className="ft-scenarios">
          {(["standard","empty","problem"] as const).map((scene, index) => <button key={scene} aria-pressed={reset === scene}
            onClick={() => setReset(scene)}>{["初始样例","空账号","识别失败"][index]}</button>)}
        </div>
        {reset && <button className="btn ft-full" onClick={() => {
          close();
          restart(reset, reset === "problem" ? "/trips/forest" : "/");
        }}>重置演示并进入所选场景</button>}
      </Sheet>}
    </>
  );
}
