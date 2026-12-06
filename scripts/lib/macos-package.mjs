import { cp } from "node:fs/promises";
import { join } from "node:path";

export { copyApplication } from "./desktop-package.mjs";

export async function copyLauncherLocalizations(root, resources) {
  for (const language of ["en", "it"]) {
    const directory = language + ".lproj";
    await cp(join(root, "apps/desktop/localizations", directory), join(resources, directory), { recursive: true });
  }
}
