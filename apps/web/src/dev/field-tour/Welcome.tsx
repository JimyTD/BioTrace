import { useRef, useState } from "react";
import { Glyph } from "../field-album/common";
import { album, cover, serial, trip } from "../field-album/data";
import type { AccountProps } from "./Account";
import "./welcome.css";

const folios = [
  { title: "把旅途装进相册", page: "旅途", specimen: "squirrel",
    copy: "为这次出行建一本相册。拍下路上遇见的生命，等照片显影，看看它叫什么。" },
  { title: "沿着地图重逢", page: "地图", specimen: "dragonfly",
    copy: "照片里的拍摄地点会留在地图上。点开一个标记，回到当时的水塘边。" },
  { title: "慢慢集成图鉴", page: "图鉴", specimen: "bird",
    copy: "收下识别结果，图鉴就多一条记录。下次遇见它，还能翻看从前的照片。" },
];

function Intro({ enter }: Pick<AccountProps, "enter">) {
  const [index, setIndex] = useState(0);
  const origin = useRef(0);
  const current = folios[index];
  const item = album.find(photo => photo.id === current.specimen)!;
  const last = index === folios.length - 1;
  return (
    <section className="ft-welcome ft-w-intro">
      <div className="ft-w-top">
        {index > 0 && <button type="button" aria-label="上一页" onClick={() => setIndex(index - 1)}>
          <Glyph name="back" />
        </button>}
        <span>{serial(index + 1)} / {serial(folios.length)}</span>
      </div>
      <div className="ft-w-folio" key={item.id} aria-live="polite"
        onTouchStart={event => { origin.current = event.touches[0].clientX; }}
        onTouchEnd={event => {
          const delta = origin.current - event.changedTouches[0].clientX;
          if (Math.abs(delta) > 48) setIndex(Math.min(folios.length - 1, Math.max(0, index + Math.sign(delta))));
        }}>
        <figure className="ft-w-print">
          <img src={item.photo} alt={item.name} />
          <figcaption><span>{item.place} · {item.name}</span><time>{item.date}</time></figcaption>
        </figure>
        <div className="ft-w-chapter"><Glyph name={index === 0 ? "album" : index === 1 ? "pin" : "collection"} size={17} />{current.page}</div>
        <h1>{current.title}</h1>
        <p>{current.copy}</p>
      </div>
      <footer className="ft-w-turn">
        {!last && <button type="button" onClick={() => enter("/")}>跳过</button>}
        <button type="button" className="ft-w-action" onClick={() => last ? enter("/") : setIndex(index + 1)}>
          {last ? "开始旅途" : "继续"}<Glyph name="next" size={18} />
        </button>
      </footer>
    </section>
  );
}

function Download({ enter }: Pick<AccountProps, "enter">) {
  const [done, setDone] = useState(false);
  return (
    <>
      <div className="ft-w-center">
        <img src="/brand/icon-tile-framed.svg" width="82" height="82" alt="" />
        <h1>BioTrace 安卓版</h1>
        <p>带上随行影集，拍下身边的生命。</p>
      </div>
      <div className="ft-w-actions">
        {done ? (
          <p role="status">模拟下载完成。此演示未向设备写入安装包。</p>
        ) : (
          <button type="button" className="ft-w-action" onClick={() => setDone(true)}>模拟下载 Android 安装包</button>
        )}
        <button type="button" onClick={() => enter("/login")}>使用浏览器版本</button>
      </div>
    </>
  );
}

function Reset({ email, close }: { email: string; close: () => void }) {
  const [step, setStep] = useState(0);
  return (
    <>
      <div className="ft-w-center">
        <h1>重置密码</h1>
        <p>{email}</p>
        <p role="status">{[
          "在本页模拟找回密码，无需输入真实信息。",
          "示例重置码 386 017 已填入，未发送邮件。",
          "演示完成。真实账号和密码保持不变。",
        ][step]}</p>
      </div>
      <button type="button" className="ft-w-action" onClick={() => step === 2 ? close() : setStep(step + 1)}>
        {["模拟获取重置码", "模拟重置密码", "返回登录"][step]}
      </button>
    </>
  );
}

function SignIn({ screen, enter, profile, update }: AccountProps) {
  const [name, setName] = useState(profile.name);
  const [reset, setReset] = useState(false);
  const register = screen === "register";
  const download = screen === "download";
  const back = () => reset ? setReset(false) : enter("/login");
  return (
    <section className="ft-welcome">
      <div className="ft-w-top">
        {register || download || reset ? (
          <button type="button" onClick={back}><Glyph name="back" size={18} />返回登录</button>
        ) : (
          <strong><span className="fa-snail" />BioTrace</strong>
        )}
      </div>
      {download ? <Download enter={enter} /> : reset ? <Reset email={profile.email} close={back} /> : (
        <>
          <div className="ft-w-center">
            <figure className="ft-w-print">
              <img src={cover} alt="阳光穿过树叶，洒在林间步道上" />
              <figcaption><span>{trip}</span><time>{album[0].date}</time></figcaption>
            </figure>
            <h1>{register ? "创建演示账号" : "识尽众生，山海入怀"}</h1>
          </div>
          <form className="ft-w-actions" onSubmit={event => {
            event.preventDefault();
            if (register) update({ name: name.trim() || profile.name });
            enter("/intro");
          }}>
            <div className="ft-w-line"><span>示例邮箱</span><strong>{profile.email}</strong></div>
            {register && <label className="ft-w-line">昵称
              <input autoComplete="off" maxLength={40} value={name} onChange={event => setName(event.target.value)} />
            </label>}
            <p>仅在本次演示中体验，无需密码。</p>
            <button type="submit" className="ft-w-action">
              {register ? "创建并进入" : "登录演示账号"}<Glyph name="next" size={18} />
            </button>
            {!register && <div className="ft-w-links">
              <button type="button" onClick={() => enter("/register")}>创建账号</button>
              <button type="button" onClick={() => setReset(true)}>忘记密码</button>
              <button type="button" onClick={() => enter("/download")}>下载 App</button>
            </div>}
          </form>
        </>
      )}
    </section>
  );
}

export function Welcome(props: AccountProps) {
  return props.screen === "intro" ? <Intro enter={props.enter} /> : <SignIn key={props.screen} {...props} />;
}
