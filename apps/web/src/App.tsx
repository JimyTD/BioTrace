import { lazy, Suspense, useEffect, useState } from "react";
import { listenAndroidBack } from "./androidBack";
import {
  matchPath,
  NavLink,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useParams,
} from "react-router-dom";
import { t } from "@biotrace/messages";
import { api, type User } from "./api";
import ForceAppUpdateGate from "./components/ForceAppUpdateGate";
import { FieldIcon } from "./components/FieldIcon";
import PageOverlay from "./PageOverlay";
import CollectionPage from "./pages/CollectionPage";
import CollectionPetCardPage from "./pages/CollectionPetCardPage";
import CollectionPetsPage from "./pages/CollectionPetsPage";
import CollectionSpeciesCardPage from "./pages/CollectionSpeciesCardPage";
import CollectionSpeciesPage from "./pages/CollectionSpeciesPage";
import CollectionTreePage from "./pages/CollectionTreePage";
import LoginPage from "./pages/LoginPage";
import OnboardInsert from "./components/OnboardInsert";
import { hasOnboardSeen, markOnboardSeen } from "./onboardSeen";
import MapPage from "./pages/MapPage";
import MeAboutPage from "./pages/MeAboutPage";
import MeAppearancePage from "./pages/MeAppearancePage";
import MeIdentifyPage from "./pages/MeIdentifyPage";
import MePage from "./pages/MePage";
import MeProfilePage from "./pages/MeProfilePage";
import MeSecurityPage from "./pages/MeSecurityPage";
import ObservationDetailPage from "./pages/ObservationDetailPage";
import ObservationSettlePage from "./pages/ObservationSettlePage";
import PinLocationPage from "./pages/PinLocationPage";
import TripAlbumPage from "./pages/TripAlbumPage";
import TripManagePage from "./pages/TripManagePage";
import TripsPage from "./pages/TripsPage";
import { peekLiftBackground } from "./photoLiftHandoff";
import { RealLocationContext } from "./realLocation";
import { applyUserTheme, mergePersistedTheme, persistThemeIfUnset } from "./themeAccount";
import { collectionOriginPath } from "./collectionNavigation";

const SettleArtPreviewPage = import.meta.env.DEV
  ? lazy(() => import("./pages/SettleArtPreviewPage"))
  : null;

function TripsShelf({ userId }: { userId: string }) {
  const { id } = useParams();
  return (
    <TripsPage key={userId} userId={userId} activeTripId={id}>
      {id && <TripAlbumPage key={id} userId={userId} />}
    </TripsPage>
  );
}

function CollectionLayout({ userId }: { userId: string }) {
  return (
    <>
      <CollectionPage key={userId} userId={userId} />
      <Outlet />
    </>
  );
}

function SpeciesListLayout() {
  const fromHome = collectionOriginPath(useLocation().state) === "/collection";
  return (
    <>
      {!fromHome ? <CollectionSpeciesPage /> : null}
      <Outlet />
    </>
  );
}

function PetsListLayout() {
  const fromHome = collectionOriginPath(useLocation().state) === "/collection";
  return (
    <>
      {!fromHome ? <CollectionPetsPage /> : null}
      <Outlet />
    </>
  );
}

function AppShell({
  user,
  setUser,
  onOpenHelp,
}: {
  user: User;
  setUser: (user: User | null) => void;
  onOpenHelp: () => void;
}) {
  const location = useLocation();
  const background = peekLiftBackground(location);
  const overlayPhoto =
    Boolean(background) &&
    Boolean(
      matchPath("/observations/:id", location.pathname) ||
        matchPath("/settle/:id", location.pathname),
    );
  const collectionHeld = Boolean(
    location.pathname.startsWith("/collection") ||
      (background && background.pathname.startsWith("/collection")),
  );

  return (
    <RealLocationContext.Provider value={location}>
      <div className="app-shell">
        <header className="app-topbar">
          <span className="app-wordmark">{t("app.name")}</span>
        </header>
        <main className="content">
          <Routes location={overlayPhoto ? background : location}>
            <Route element={<TripsShelf userId={user.id} />}>
              <Route index element={null} />
              <Route path="trips/:id" element={null} />
            </Route>
            <Route path="/trips/:id/manage" element={<TripManagePage userId={user.id} />} />
            <Route path="/observations/:id/pin" element={<PinLocationPage />} />
            <Route path="/observations/:id" element={<ObservationDetailPage userId={user.id} />} />
            <Route path="/settle/:id" element={<ObservationSettlePage userId={user.id} />} />
            {SettleArtPreviewPage && (
              <Route
                path="/dev/settle-art"
                element={
                  <Suspense fallback={null}>
                    <SettleArtPreviewPage />
                  </Suspense>
                }
              />
            )}
            <Route path="/map" element={<MapPage />} />
            <Route path="/collection" element={<CollectionLayout userId={user.id} />}>
              <Route index element={null} />
            </Route>
            <Route path="/collection/species" element={<SpeciesListLayout />}>
              <Route index element={null} />
              <Route
                path="pet/:id"
                element={
                  <PageOverlay className="is-species">
                    <CollectionPetCardPage />
                  </PageOverlay>
                }
              />
              <Route
                path=":id"
                element={
                  <PageOverlay className="is-species">
                    <CollectionSpeciesCardPage />
                  </PageOverlay>
                }
              />
            </Route>
            <Route path="/collection/pets" element={<PetsListLayout />}>
              <Route index element={null} />
              <Route
                path=":id"
                element={
                  <PageOverlay className="is-species">
                    <CollectionPetCardPage />
                  </PageOverlay>
                }
              />
            </Route>
            <Route path="/collection/tree" element={<CollectionTreePage key={user.id} userId={user.id} />} />
            <Route path="/collection/tree/*" element={<CollectionTreePage key={user.id} userId={user.id} />} />
            <Route
              path="/me"
              element={<MePage user={user} onLogout={() => setUser(null)} onOpenHelp={onOpenHelp} />}
            />
            <Route
              path="/me/profile"
              element={<MeProfilePage user={user} onUserUpdated={setUser} />}
            />
            <Route path="/me/security" element={<MeSecurityPage />} />
            <Route path="/me/identify" element={<MeIdentifyPage />} />
            <Route path="/me/appearance" element={<MeAppearancePage user={user} onUserUpdated={setUser} />} />
            <Route path="/me/about" element={<MeAboutPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          {overlayPhoto ? (
            <PageOverlay className="is-photo">
              <Routes location={location}>
                <Route path="/observations/:id" element={<ObservationDetailPage userId={user.id} />} />
                <Route path="/settle/:id" element={<ObservationSettlePage userId={user.id} />} />
              </Routes>
            </PageOverlay>
          ) : null}
        </main>
        <nav className="nav">
          <NavLink to="/" end className={({ isActive }) =>
            isActive || (!collectionHeld && /^\/(trips|observations|settle)\//.test(location.pathname)) ? "active" : undefined}>
            <FieldIcon name="trips" />{t("nav.trips")}
          </NavLink>
          <NavLink to="/map"><FieldIcon name="map" />{t("nav.map")}</NavLink>
          <NavLink
            to="/collection"
            className={({ isActive }) => (isActive || collectionHeld ? "active" : undefined)}
          >
            <FieldIcon name="collection" />{t("nav.collection")}
          </NavLink>
          <NavLink to="/me"><FieldIcon name="me" />{t("nav.me")}</NavLink>
        </nav>
      </div>
    </RealLocationContext.Provider>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [flyleaf, setFlyleaf] = useState(false);
  const [onboardReplay, setOnboardReplay] = useState(false);

  function takeSessionUser(next: User) {
    applyUserTheme(next);
    setUser(next);
    void persistThemeIfUnset(next).then((u) => {
      setUser((cur) => mergePersistedTheme(cur, u));
    });
  }

  useEffect(() => listenAndroidBack(), []);

  useEffect(() => {
    api
      .me()
      .then((r) => {
        takeSessionUser(r.user);
        setFlyleaf(false);
      })
      .catch(() => {
        setUser(null);
        setFlyleaf(true);
      })
      .finally(() => setBooting(false));
  }, []);

  if (booting) {
    return (
      <div className="login-screen is-boot">
        <p className="muted">{t("app.loading")}</p>
      </div>
    );
  }

  const showOnboard = Boolean(
    user && !flyleaf && (onboardReplay || !hasOnboardSeen(user.id)),
  );

  return (
    <>
      {user ? (
        <>
          <ForceAppUpdateGate enabled />
          <AppShell
            user={user}
            onOpenHelp={() => setOnboardReplay(true)}
            setUser={(next) => {
              setUser(next);
              if (!next) {
                setFlyleaf(true);
                setOnboardReplay(false);
              }
            }}
          />
        </>
      ) : null}
      {showOnboard && user ? (
        <OnboardInsert
          mode={onboardReplay ? "replay" : "first"}
          onClose={() => {
            markOnboardSeen(user.id);
            setOnboardReplay(false);
          }}
        />
      ) : null}
      {flyleaf ? (
        <LoginPage
          onLoggedIn={takeSessionUser}
          onOpened={() => setFlyleaf(false)}
        />
      ) : null}
    </>
  );
}
