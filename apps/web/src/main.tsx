import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { AppUnlock } from "./AppUnlock.tsx";
import { AppLanguageProvider, useAppLanguage } from "./AppLanguage.tsx";
import "./desktop-type.css";

const App = lazy(() => import("./App.tsx").then(module => ({ default: module.App })));

function LoadingWorkspace() {
  const { t } = useAppLanguage();
  return <main><p role="status">{t("loadingSavedData")}</p></main>;
}

createRoot(document.getElementById("root")!).render(
  <AppLanguageProvider>
    <AppUnlock>
      <Suspense fallback={<LoadingWorkspace />}>
        <App />
      </Suspense>
    </AppUnlock>
  </AppLanguageProvider>,
);
