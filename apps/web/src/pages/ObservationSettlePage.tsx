import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { t } from "@biotrace/messages";
import { api, type Observation } from "../api";
import { taxonRankLabel, observationDisplay } from "../taxonDisplay";
import { identifyByLine } from "../identifyLabel";
import { useBackClose } from "../androidBack";
import { ListTagRow } from "../components/ListTagRow";
import ReidentifyDialog from "../components/ReidentifyDialog";
import { themeSlot } from "../themes/slots";
import { peekObservation, rememberObservation } from "../pageCache";
import { petBreedLabel } from "../petIdentity";
import { peekLiftBackground } from "../photoLiftHandoff";

/** 打在片框上的日期。给卡纸型皮肤用，取月-日，和相册格上那行同一个形状。 */
function stampDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function ObservationSettlePage({ userId }: { userId?: string }) {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const background = peekLiftBackground(location);
  const [result, setResult] = useState<Observation | null>(null);
  const cached = peekObservation(id);
  const current = result?.id === id ? result : null;
  const obs = current ?? (cached?.status === "pending_settle" ? cached : null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"sealed" | "revealing" | "open">("sealed");
  const [claiming, setClaiming] = useState(false);
  const [reidentifyOpen, setReidentifyOpen] = useState(false);
  const [reidentifying, setReidentifying] = useState(false);
  useBackClose(() => {
    if (obs) navigate(`/trips/${obs.tripId}`);
    else navigate("/");
  });

  useEffect(() => {
    let active = true;
    setPhase("sealed");
    setError(null);
    api
      .getObservation(id, true)
      .then(({ observation }) => {
        if (!active) return;
        if (observation.status === "settled" || observation.status === "failed") {
          navigate(`/observations/${id}`, {
            replace: true,
            state: background ? { background } : undefined,
          });
          return;
        }
        setResult(observation);
        // 带揭晓内容的响应只留在开包页，不能进入共享的详情缓存。
        if (observation.status !== "pending_settle") rememberObservation(observation);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : t("settle.failed"));
      });
    return () => { active = false; };
  }, [id, navigate, background]);

  const canOpen = phase === "sealed" && current?.status === "pending_settle";

  function onOpen() {
    if (!canOpen) return;
    setPhase("revealing");
  }

  const onRevealed = useCallback(() => setPhase("open"), []);

  async function onClaim() {
    if (!obs) return;
    setClaiming(true);
    setError(null);
    try {
      const { observation } = await api.settleObservation(obs.id);
      rememberObservation(observation);
      navigate(`/trips/${obs.tripId}`, { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : t("settle.failed"));
      setClaiming(false);
    }
  }

  async function onReidentify(description: string) {
    if (!obs) return;
    setReidentifying(true);
    setError(null);
    try {
      const { observation } = await api.reidentifyObservation(obs.id, description);
      setReidentifyOpen(false);
      setPhase("sealed");
      if (observation.status === "pending_settle") {
        setResult(null);
        const fresh = await api.getObservation(obs.id, true);
        setResult(fresh.observation);
      } else {
        rememberObservation(observation);
        setResult(observation);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("detail.reidentifyFailed"));
    } finally {
      setReidentifying(false);
    }
  }

  useEffect(() => {
    if (current?.status !== "analyzing") return;
    let active = true;
    const timer = window.setInterval(() => {
      void api
        .getObservation(id, true)
        .then(({ observation }) => {
          if (!active) return;
          if (observation.status === "failed" || observation.status === "settled") {
            navigate(`/observations/${id}`, {
              replace: true,
              state: background ? { background } : undefined,
            });
            return;
          }
          setResult(observation);
          if (observation.status !== "pending_settle") rememberObservation(observation);
        })
        .catch(() => undefined);
    }, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [id, current?.status, navigate, background]);

  if (error && !current) {
    return (
      <div className="stack">
        <p className="error">{error}</p>
        <Link className="btn secondary" to={obs ? `/trips/${obs.tripId}` : "/"}>
          {t("common.back")}
        </Link>
      </div>
    );
  }

  if (!obs) return <p className="muted">{t("app.loading")}</p>;

  const names = observationDisplay(obs);
  const title = names.title ?? t("detail.unnamed");
  const waitingIdentify = obs.status === "analyzing";
  const sealed = phase === "sealed";
  const SettleStage = themeSlot("settleStage");

  return (
    <div className="stack settle-page">
      <header className="page-head">
        <h1 className="page-title">{t("settle.title")}</h1>
        <p className="lede">{t("settle.lede")}</p>
      </header>

      <div className={`settle-card ${phase}`}>
        <div className="settle-card-inner">
          <SettleStage
            key={obs.id}
            phase={phase}
            photoUrl={obs.displayUrl}
            photoAlt={sealed ? "" : title}
            name={sealed ? "" : title}
            scientific={sealed ? null : names.scientificName}
            openAction={sealed ? {
              label: waitingIdentify ? t("detail.reidentifying") : canOpen ? t("settle.open") : t("app.loading"),
              onOpen: canOpen ? onOpen : undefined,
            } : undefined}
            rarity={obs.rarity}
            mark={{ when: stampDate(obs.capturedAt), where: obs.locationLabel }}
            onRevealed={onRevealed}
          />

          {!sealed && (
            <div className="settle-reveal stack">
              {phase === "revealing" ? (
                <p className="muted">{t("settle.opening")}</p>
              ) : (
                <>
                  <strong className="settle-name">{title}</strong>
                  {names.scientificLine ? <span className="muted">{names.scientificLine}</span> : null}
                  {names.accepted ? (
                    <span className="muted">{t("detail.acceptedScientificName", { name: names.accepted })}</span>
                  ) : null}
                  {petBreedLabel(obs) ? (
                    <span className="muted">
                      {t("detail.breed")} · {petBreedLabel(obs)}
                    </span>
                  ) : null}
                  <ListTagRow tags={obs.tags} />
                  {(() => {
                    const by = identifyByLine(obs.identifyProvider, obs.identifyModel);
                    return by ? <span className="muted identify-by">{by}</span> : null;
                  })()}
                  {names.rank ? (
                    <span className="muted">
                      {t("album.reliableTo", { rank: taxonRankLabel(names.rank) })}
                    </span>
                  ) : null}
                  {obs.settleTier === "weak" ? (
                    <p className="muted">{t("settle.tierWeak")}</p>
                  ) : null}
                  {obs.blurb ? <p className="blurb">{obs.blurb}</p> : null}
                  {[obs.habitatZh, obs.habitZh, obs.phenologyZh]
                    .filter((value): value is string => Boolean(value?.trim()))
                    .slice(0, 2)
                    .map((value, index) => (
                      <p className="muted settle-ecology" key={index}>
                        {value}
                      </p>
                    ))}

                  <button className="btn settle-claim" type="button" disabled={claiming || reidentifying} onClick={onClaim}>
                    {claiming ? t("settle.claiming") : t("settle.claim")}
                  </button>
                  {userId && obs.userId === userId ? (
                    <button
                      className="btn secondary"
                      type="button"
                      disabled={claiming || reidentifying}
                      onClick={() => setReidentifyOpen(true)}
                    >
                      {reidentifying ? t("detail.reidentifying") : t("detail.reidentify")}
                    </button>
                  ) : null}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {error ? <p className="error">{error}</p> : null}

      <ReidentifyDialog
        open={reidentifyOpen}
        busy={reidentifying}
        initialDescription={obs.description}
        onCancel={() => {
          if (!reidentifying) setReidentifyOpen(false);
        }}
        onConfirm={onReidentify}
      />
      <Link className="btn secondary settle-back" to={`/trips/${obs.tripId}`}>
        {t("settle.backAlbum")}
      </Link>
    </div>
  );
}
