import { useRef, useState } from "react";
import { MeRowIcon } from "../../components/MeRowIcon";
import { tripFilmFrameUrl } from "../../themes";
import { Glyph } from "../field-album/common";
import { album } from "../field-album/data";
import "./account.css";

type Profile = { name: string; email: string; used: number; limit: number };

export type AccountProps = {
  screen: string;
  enter: (path: string) => void;
  profile: Profile;
  update: (changes: Partial<Profile>) => void;
};

const sections = [
  ["security", "账号安全"],
  ["identify", "识图高级设置"],
  ["appearance", "外观"],
  ["help", "帮助"],
  ["about", "关于"],
] as const;

function Usage({ used, limit }: Profile) {
  return (
    <div className="ft-a-quota">
      <div>今日平台识图<span>{limit > 0 ? `${used} / ${limit}` : "未限制"}</span></div>
      {limit > 0 && <progress aria-label="今日平台识图用量" value={used} max={limit} />}
    </div>
  );
}

function Identity({ name, email }: Profile) {
  return (
    <span className="ft-a-identity">
      <span className="ft-a-initial">{Array.from(name || email)[0]?.toUpperCase()}</span>
      <span><strong>{name || email}</strong>{name && <small>{email}</small>}</span>
    </span>
  );
}

function AccountHome({ profile, enter }: AccountProps) {
  const help = useRef<HTMLDialogElement>(null);
  const logout = useRef<HTMLDialogElement>(null);
  return (
    <>
      <h1>我的</h1>
      <button type="button" className="ft-a-profile" onClick={() => enter("/me/profile")}>
        <Identity {...profile} /><span>编辑资料</span>
      </button>
      <Usage {...profile} />
      <nav className="ft-a-menu">
        {sections.map(([key, label]) => (
          <button type="button" key={key} onClick={() => key === "help" ? help.current?.showModal() : enter(`/me/${key}`)}>
            <MeRowIcon name={key} />
            <span>{label}</span>
            {key === "appearance" && <small>随行影集</small>}
            <Glyph name="down" size={17} />
          </button>
        ))}
      </nav>
      <button type="button" className="ft-a-secondary" onClick={() => logout.current?.showModal()}>退出登录</button>
      <dialog ref={help} className="ft-a-dialog" aria-label="帮助">
        <header>
          <h2>帮助</h2>
          <button type="button" aria-label="关闭" onClick={() => help.current?.close()}><Glyph name="close" /></button>
        </header>
        <h3>怎样收录照片？</h3>
        <p>打开旅途相册，点开带金色蝶纹的照片。显影后确认识别结果，点「收进图鉴」即可。</p>
        <h3>为什么有的照片不在地图上？</h3>
        <p>只有带位置的照片会显示在地图上。可以在照片详情里补上拍摄地点。</p>
        <h3>能和朋友共用相册吗？</h3>
        <p>在旅途管理中获取共享码。同行的朋友可从旅途页的加号入口加入。</p>
        <button type="button" className="ft-a-primary" onClick={() => enter("/intro")}>重看新手引导</button>
      </dialog>
      <dialog ref={logout} className="ft-a-dialog" aria-label="退出登录">
        <h2>退出演示账号？</h2>
        <p>将返回登录页，不影响真实账号。</p>
        <button type="button" className="ft-a-primary" onClick={() => enter("/login")}>退出登录</button>
        <button type="button" className="ft-a-secondary" onClick={() => logout.current?.close()}>取消</button>
      </dialog>
    </>
  );
}

function EditProfile({ profile, update }: AccountProps) {
  const [name, setName] = useState(profile.name);
  const [saved, setSaved] = useState(false);
  return (
    <form onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      update({ name: name.trim() });
      setSaved(true);
    }}>
      <Identity {...profile} />
      <label className="ft-a-field">昵称
        <input value={name} autoComplete="off" maxLength={40} onChange={event => {
          setName(event.target.value);
          setSaved(false);
        }} />
      </label>
      <p role="status">{saved ? "演示昵称已保存。" : "昵称只用于本次演示。"}</p>
      <button className="ft-a-primary" disabled={!name.trim() || name.trim() === profile.name}>保存昵称</button>
    </form>
  );
}

function Security({ email }: Profile) {
  const [done, setDone] = useState(false);
  return (
    <>
      <h2>修改密码</h2>
      <p>{email}</p>
      <dl className="ft-a-facts">
        <div><dt>当前密码</dt><dd>••••••••</dd></div>
        <div><dt>新密码</dt><dd>••••••••••</dd></div>
      </dl>
      <p role="status">{done ? "已模拟修改密码，真实密码未变。" : "已填入示例密码，演示不会读取或保存真实密码。"}</p>
      <button type="button" className="ft-a-primary" disabled={done} onClick={() => setDone(true)}>
        {done ? "演示完成" : "模拟保存新密码"}
      </button>
    </>
  );
}

function Identify({ profile }: AccountProps) {
  const [own, setOwn] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <>
      <Usage {...profile} />
      <p>平台额度每天在 UTC 零点重置。使用自己的密钥不消耗平台额度。</p>
      <button className="ft-a-switch" type="button" role="switch" aria-checked={own}
        onClick={() => { setOwn(!own); setSaved(false); }}>
        使用我的识图密钥<span />
      </button>
      {own && <dl className="ft-a-facts">
        <div><dt>接口地址</dt><dd>https://example.invalid/v1</dd></div>
        <div><dt>模型</dt><dd>vision-demo</dd></div>
        <div><dt>示例密钥</dt><dd>•••• DEMO</dd></div>
      </dl>}
      <p role="status">{saved ? `模拟保存成功，已选择${own ? "示例密钥" : "平台识图"}。离开本页后还原。`
        : "此页仅演示设置流程，不读取密钥，也不连接识图服务。"}</p>
      <button type="button" className="ft-a-primary" disabled={saved} onClick={() => setSaved(true)}>模拟保存设置</button>
      {saved && own && <button type="button" className="ft-a-secondary" onClick={() => setOwn(false)}>清除示例密钥</button>}
    </>
  );
}

function Appearance() {
  const [daylight, setDaylight] = useState(false);
  const sample = album[0];
  return (
    <>
      <div className="ft-a-options" role="group" aria-label="对比外观">
        <button type="button" aria-pressed={!daylight} onClick={() => setDaylight(false)}>随行影集</button>
        <button type="button" aria-pressed={daylight} onClick={() => setDaylight(true)}>日光图版</button>
      </div>
      <div className="ft-a-preview" data-theme={daylight ? "daylight" : "clear"}>
        <figure>
          <div>
            <img src={sample.photo} alt={sample.name} />
            {daylight && <img className="ft-a-film" src={tripFilmFrameUrl("daylight")} alt="" />}
          </div>
          <figcaption>{sample.name}<time>{sample.date}</time></figcaption>
        </figure>
      </div>
      <h2>{daylight ? "日光图版" : "随行影集"}</h2>
      <p>{daylight ? "暖米色底，照片嵌入带齿孔的胶片框。" : "冷白底，暖白相纸，拍摄日期印在相纸下沿。"}</p>
      <p>切换仅改变上方预览，不会修改账号外观。</p>
    </>
  );
}

function About() {
  const [checked, setChecked] = useState(false);
  return (
    <div className="ft-a-about">
      <img src="/brand/icon-tile-framed.svg" alt="" width="76" height="76" />
      <h2>BioTrace</h2>
      <p>识尽众生，山海入怀</p>
      <p role="status">{checked ? "已模拟检查更新，未连接服务器。" : "随行影集 · 本地演示版"}</p>
      <button type="button" className="ft-a-secondary" disabled={checked} onClick={() => setChecked(true)}>
        {checked ? "检查演示完成" : "模拟检查更新"}
      </button>
    </div>
  );
}

export function Account(props: AccountProps) {
  return (
    <section className="ft-account">
      {props.screen === "me" && <AccountHome {...props} />}
      {props.screen === "me/profile" && <EditProfile {...props} />}
      {props.screen === "me/security" && <Security {...props.profile} />}
      {props.screen === "me/identify" && <Identify {...props} />}
      {props.screen === "me/appearance" && <Appearance />}
      {props.screen === "me/about" && <About />}
    </section>
  );
}
