import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { t } from "@biotrace/messages";
import { useBackClose } from "../../androidBack";
import { tripFrontispieceUrl } from "../../themes/tripAssets";
import type { TripShelfProps } from "../../themes/slots";
import TripBookLayer from "../TripBookLayer";
import { Entry, Icon, BookCover } from "./Book";
import { Deck, bookIndex } from "./Deck";

type Mode = "new" | "join";

type Props = TripShelfProps & { sampleHint?: ReactNode; previewPortrait?: boolean };

function CreateDialog({ initial, close, add, sampleHint }: Pick<Props, "add" | "sampleHint"> & { initial: Mode; close: () => void }) {
  const [saving, setSaving] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState(initial);
  const [draft, setDraft] = useState({ new: "", join: "" });
  const [error, setError] = useState<string | null>(null);
  const value = draft[mode].trim();
  const joining = mode === "join";

  useBackClose(() => { if (!saving) close(); }, true, 50);

  useEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return () => dialog.close();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!value || saving) return;
    setSaving(true);
    setError(null);
    try {
      await add(mode, value);
      close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t(joining ? "trips.joinFailed" : "trips.createFailed"));
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="journey-dialog" aria-labelledby="journey-dialog-title"
      onCancel={event => { if (saving) event.preventDefault(); else close(); }}
      onClick={event => { if (!saving && event.target === event.currentTarget) close(); }}>
      <div className="journey-dialog-body">
        <div className="journey-dialog-head">
          <h2 id="journey-dialog-title">{t("trips.addTitle")}</h2>
          <button type="button" className="journey-icon-button" disabled={saving} aria-label={t("common.close")} onClick={close}><Icon name="x" /></button>
        </div>
        <div className="journey-modes" role="group" aria-label={t("trips.add")}>
          {(["new", "join"] as const).map(option => (
            <button key={option} type="button" disabled={saving} aria-pressed={mode === option} onClick={() => {
              setMode(option);
              setError(null);
              dialogRef.current?.querySelector("input")?.focus();
            }}>
              <Icon name={option === "new" ? "plus" : "users"} />
              {t(option === "new" ? "trips.createLabel" : "trips.joinAction")}
            </button>
          ))}
        </div>
        <form onSubmit={submit}>
          <label htmlFor="journey-value">{t(joining ? "trips.code" : "trips.name")}</label>
          <input id="journey-value" className="input" disabled={saving} maxLength={joining ? 32 : 120} autoComplete="off"
            value={draft[mode]} placeholder={t(joining ? "trips.codeExample" : "trips.nameExample")}
            onChange={event => { setDraft({ ...draft, [mode]: event.target.value }); setError(null); }} />
          {joining && sampleHint}
          {error && <p role="alert" className="error">{error}</p>}
          <button className="btn" disabled={!value || saving} type="submit">{saving ? t(joining ? "trips.joining" : "app.loading") : t(joining ? "trips.joinAction" : "trips.createAction")}</button>
        </form>
      </div>
    </dialog>
  );
}

export function FieldShelf({ trips, activeTripId: id, initialId, pinnedId, loading, error, add, onOpen, onSelect, children, sampleHint, previewPortrait }: Props) {
  const [showBook, setShowBook] = useState(true);
  const portrait = previewPortrait ?? showBook;
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState(false);
  const [creating, setCreating] = useState<Mode | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const shelf = useRef<HTMLDivElement>(null);
  const normalized = query.trim().toLocaleLowerCase();
  const books = trips.map((trip, index) => ({ trip, volume: trips.length - index, pinned: trip.id === pinnedId }));
  const position = cursor ?? Math.max(0, trips.findIndex(trip => trip.id === initialId));
  const visible = books.filter(({ trip }) => `${trip.title} ${trip.placeSummary ?? ""}`.toLocaleLowerCase().includes(normalized));
  const current = books.find(({ trip }) => trip.id === id);
  const deck = portrait && !search && !!books.length;
  const selected = books.length ? bookIndex(position, books.length) : 0;

  useBackClose(toggleSearch, search && !id && !creating);
  useBackClose(() => setShowBook(true), !portrait && !search && !id && !creating && previewPortrait == null);

  useLayoutEffect(() => {
    if (deck) shelf.current?.closest("main")?.scrollTo(0, 0);
    else if (!search) shelf.current?.querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
  }, [deck, search]);

  useEffect(() => {
    if (search) input.current?.focus();
  }, [search]);

  function toggleSearch() {
    setSearch(!search);
    setQuery("");
  }

  function move(step: number) {
    const next = position + step;
    setCursor(next);
    onSelect(trips[bookIndex(next, trips.length)].id);
  }

  async function addToShelf(mode: Mode, value: string) {
    await add(mode, value);
    setSearch(false);
    setQuery("");
    setCursor(0);
    setShowBook(true);
    shelf.current?.closest("main")?.scrollTo(0, 0);
  }

  return (
    <div className="journey-stage">
      <div ref={shelf} className={`page-trips journey-shelf${deck ? " is-portrait" : ""}`} inert={!!id}>
        <header className="journey-heading">
          <div className="journey-heading-title">
            <h1>{t("trips.title")}</h1>
            {!loading && !error && !!trips.length && <span>{t("trips.books", { count: visible.length })}</span>}
          </div>
          <div className="journey-heading-actions">
            {previewPortrait == null && !!trips.length && !search && (
              <button type="button" className="journey-directory" onClick={() => setShowBook(!portrait)}>
                <Icon name={portrait ? "grid" : "book"} />
                {t(portrait ? "trips.directory" : "trips.toShelf")}
              </button>
            )}
            {!!trips.length && <button type="button" className="journey-icon-button"
              aria-label={t(search ? "common.close" : "trips.search")} title={t("trips.search")} aria-expanded={search}
              onClick={toggleSearch}><Icon name={search ? "x" : "search"} /></button>}
            <button type="button" disabled={loading} className="journey-icon-button is-add" aria-haspopup="dialog"
              aria-label={t("trips.add")} title={t("trips.add")} onClick={() => setCreating("new")}><Icon name="plus" /></button>
          </div>
        </header>
        {search && (
          <div className="journey-search">
            <Icon name="search" />
            <input ref={input} value={query} type="search" onKeyDown={event => { if (event.key === "Escape") toggleSearch(); }}
              onChange={event => setQuery(event.target.value)} placeholder={t("trips.search")} aria-label={t("trips.search")} />
          </div>
        )}
        {loading ? <p className="journey-empty">{t("trips.loading")}</p> : error ? <p className="error">{error}</p> :
          deck ? <Deck books={books} position={position} move={move} opened={!!id} onOpen={onOpen} /> :
          <div className={`journey-list${previewPortrait != null && !search ? " has-feature" : ""}${visible.length === 1 ? " is-single" : ""}`}>
            {visible.map(({ trip, volume, pinned }, index) => (
              <Entry key={trip.id} trip={trip} volume={volume} pinned={pinned} active={trip.id === id} featured={previewPortrait != null && !search && index === 0}
                selected={!search && index === selected} onOpen={(row, cover) => {
                  setCursor(trips.length - volume);
                  onOpen(row, cover);
                }} />
            ))}
          </div>}
        {!loading && !error && !visible.length && (
          <div className="journey-empty">
            {trips.length ? <p>{t("trips.noMatch")}</p> : (
              <>
                <div className="journey-frontispiece" style={{ backgroundImage: `url(${tripFrontispieceUrl()})` }}>
                  <p>{t("trips.empty")}</p>
                </div>
                <div className="journey-start">
                  <button className="btn" onClick={() => setCreating("new")}>{t("trips.createLabel")}</button>
                  <button className="btn secondary" onClick={() => setCreating("join")}>{t("trips.joinAction")}</button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
      {creating && <CreateDialog initial={creating} close={() => setCreating(null)} add={addToShelf} sampleHint={sampleHint} />}
      {id && (
        <div className={deck ? "is-portrait" : undefined}>
          <TripBookLayer key={id} tripId={id} cover={current && <BookCover {...current} />}>
            {children}
          </TripBookLayer>
        </div>
      )}
    </div>
  );
}
