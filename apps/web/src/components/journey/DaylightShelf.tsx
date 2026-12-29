import { useLayoutEffect, useState, type FormEvent } from "react";
import { t } from "@biotrace/messages";
import { tripCoverFrameUrl, tripFrontispieceUrl } from "../../themes";
import { restoreContentScroll } from "../../scrollMemory";
import { tripMetaLine } from "../../tripMeta";
import type { TripShelfProps } from "../../themes/slots";
import TripBookLayer from "../TripBookLayer";

export function DaylightShelf({ trips, activeTripId, children, add, loading, error, onOpen, pinnedId }: TripShelfProps) {
  const [title, setTitle] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [first, setFirst] = useState(pinnedId);
  const pinned = first && trips.find(trip => trip.id === first);
  const ordered = pinned ? [pinned, ...trips.filter(trip => trip !== pinned)] : trips;

  useLayoutEffect(() => {
    if (!activeTripId) setFirst(pinnedId);
  }, [activeTripId, pinnedId]);

  useLayoutEffect(() => {
    if (!loading) restoreContentScroll("trips");
  }, [loading]);

  async function submit(event: FormEvent, mode: "new" | "join", value: string) {
    event.preventDefault();
    if (!value.trim() || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await add(mode, value.trim());
      if (mode === "new") setTitle("");
      else {
        setJoinCode("");
        setShowJoin(false);
      }
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : t(mode === "new" ? "trips.createFailed" : "trips.joinFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="stack page-trips" {...(activeTripId ? { inert: true } : {})}>
        <header className="page-head">
          <h1 className="page-title">{t("trips.title")}</h1>
          <p className="lede">{t("trips.lede")}</p>
        </header>

        <form className="trip-create-inline" onSubmit={event => submit(event, "new", title)}>
          <input
            id="trip-title"
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("trips.createLabel")}
          />
          <button className="btn secondary" type="submit" disabled={!title.trim() || busy || loading}>
            {t("trips.createAction")}
          </button>
        </form>

        {!showJoin ? (
          <button
            className="btn secondary trip-join-toggle"
            type="button"
            onClick={() => setShowJoin(true)}
          >
            {t("trips.joinLabel")}
          </button>
        ) : (
          <div className="trip-join-panel">
            <form className="trip-create-inline" onSubmit={event => submit(event, "join", joinCode)}>
              <input
                id="trip-join-code"
                className="input"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder={t("trips.joinLabel")}
                autoComplete="off"
              />
              <button className="btn secondary" type="submit" disabled={!joinCode.trim() || busy || loading}>
                {busy ? t("trips.joining") : t("trips.joinAction")}
              </button>
            </form>
            <button
              className="text-link trip-join-toggle"
              type="button"
              onClick={() => {
                setShowJoin(false);
                setJoinCode("");
              }}
            >
              {t("common.cancel")}
            </button>
          </div>
        )}

        {(error || message) && <p className="error">{error || message}</p>}
        {loading ? <p className="muted">{t("trips.loading")}</p> : null}

        {!loading && trips.length === 0 ? (
          <div className="trip-empty">
            <div
              className="trip-frontispiece"
              style={{ backgroundImage: `url(${tripFrontispieceUrl()})` }}
            >
              <p className="trip-empty-caption">{t("trips.empty")}</p>
            </div>
          </div>
        ) : (
          <div className="trip-cover-list">
            {ordered.map((trip) => (
              /* 外面这层只为给卡纸栅格量宽（container-type），别塞别的东西 */
              <div className="trip-cover-slot" key={trip.id}>
                <button
                  type="button"
                  className={`trip-cover${activeTripId === trip.id ? " is-book-source" : ""}${
                    (trip.memberCount ?? 1) > 1 ? " is-shared" : ""
                  }`}
                  onClick={event => {
                    const media = event.currentTarget.querySelector<HTMLElement>(".trip-cover-media");
                    onOpen(trip, media ?? event.currentTarget);
                  }}
                >
                  {/* 零件一次渲全，摆在哪由皮肤的 CSS 定。见 docs/features/皮肤主题.md §2.3 */}
                  <span className="trip-cover-media" />
                  <span className="trip-cover-window">
                    {trip.coverDisplayUrl ? (
                      <img className="trip-cover-photo" src={trip.coverDisplayUrl} alt="" />
                    ) : (
                      <span className="trip-cover-placeholder" />
                    )}
                  </span>
                  <img className="trip-cover-frame" src={tripCoverFrameUrl()} alt="" />
                  <span className="trip-cover-share">{t("trips.sharedBadge")}</span>
                  <strong className="trip-cover-title">{trip.title}</strong>
                  <span className="muted trip-cover-mark">{tripMetaLine(trip)}</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
      {activeTripId && <TripBookLayer key={activeTripId} tripId={activeTripId}>{children}</TripBookLayer>}
    </>
  );
}
