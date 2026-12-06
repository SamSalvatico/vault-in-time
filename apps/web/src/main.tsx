import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { AppUnlock } from "./AppUnlock.tsx";
import { AppLanguageProvider } from "./AppLanguage.tsx";
createRoot(document.getElementById("root")!).render(<AppLanguageProvider><AppUnlock><App /></AppUnlock></AppLanguageProvider>);
