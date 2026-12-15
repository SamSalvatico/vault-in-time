import { execFileSync } from "node:child_process";
import { stdin, stdout } from "node:process";
import { clearScreenDown, createInterface, emitKeypressEvents, moveCursor } from "node:readline";
import { releaseVersion } from "./lib/release-asset.mjs";

const platforms = [
  { name: "macOS", input: "macos" },
  { name: "Windows", input: "windows" },
  { name: "Ubuntu", input: "ubuntu" },
  { name: "Android Play" },
];
const desktopPlatforms = platforms.filter(platform => platform.input);
const desktopWorkflow = "desktop-release.yml";
const androidWorkflow = "android-play-release.yml";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
const releaseOrder = new Intl.Collator("en", { numeric: true });

function readRemoteTags(...refs) {
  const listing = git("ls-remote", "--tags", "origin", ...refs);
  return new Map(listing.split("\n").filter(Boolean).map(line => {
    const [sha, ref] = line.split("\t");
    return [ref, sha];
  }));
}

function compareReleaseVersions(left, right) {
  const [leftBase, leftPre = ""] = left.split(/-(.*)/);
  const [rightBase, rightPre = ""] = right.split(/-(.*)/);
  return releaseOrder.compare(leftBase, rightBase) || Number(!leftPre) - Number(!rightPre) || releaseOrder.compare(leftPre, rightPre);
}

function linePrompts() {
  const terminal = createInterface({ input: stdin, output: stdout });
  const answers = terminal[Symbol.asyncIterator]();
  return {
    async ask(prompt) {
      terminal.setPrompt(prompt);
      terminal.prompt();
      const { done, value } = await answers.next();
      if (done) throw new Error("Input ended before the release was confirmed.");
      return value.trim();
    },
    close: () => terminal.close(),
  };
}

function pickPlatforms() {
  const selected = new Set();
  let cursor = 0;
  const wasRaw = stdin.isRaw;
  const render = () => console.log(platforms.map(({ name }, index) =>
    `${cursor === index ? ">" : " "} [${selected.has(index) ? "x" : " "}] ${name}`
  ).join("\n"));

  console.log("Select platforms to publish. Use the arrow keys to move, Backspace to toggle, and Enter to confirm.");
  render();
  emitKeypressEvents(stdin);
  stdin.setRawMode(true);

  return new Promise((resolve, reject) => {
    function finish() {
      stdin.off("keypress", keypress);
      stdin.off("end", cancel);
      stdin.setRawMode(wasRaw);
      stdin.pause();
    }
    function cancel() {
      finish();
      reject(new Error("Release cancelled."));
    }
    function keypress(_character, key) {
      if (key.ctrl && key.name === "c") return cancel();
      if (key.name === "return" || key.name === "enter") {
        if (!selected.size) return;
        finish();
        resolve(platforms.filter((_, index) => selected.has(index)));
        return;
      }
      switch (key.name) {
        case "up": cursor = (cursor - 1 + platforms.length) % platforms.length; break;
        case "down": cursor = (cursor + 1) % platforms.length; break;
        case "space":
        case "backspace":
          if (selected.has(cursor)) selected.delete(cursor);
          else selected.add(cursor);
          break;
        default: return;
      }
      moveCursor(stdout, 0, -platforms.length);
      clearScreenDown(stdout);
      render();
    }
    stdin.on("keypress", keypress);
    stdin.once("end", cancel);
    stdin.resume();
  });
}

async function readPlatformNumbers(ask) {
  console.log(platforms.map(({ name }, index) => `  ${index + 1}. ${name}`).join("\n"));
  console.log("  5. All desktop platforms");
  const choices = (await ask("Platforms (comma-separated numbers): ")).split(",").map(choice => choice.trim());
  if (choices.some(choice => !/^[1-5]$/.test(choice))) throw new Error("Choose at least one platform by number.");
  return platforms.filter((platform, index) => choices.includes(String(index + 1)) || (platform.input && choices.includes("5")));
}

async function releaseBuild() {
  const origin = git("config", "--get", "remote.origin.url");
  const repo = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(origin)?.[1];
  if (!repo) throw new Error("Set origin to the GitHub repository that should receive the release tag.");

  git("fetch", "--no-tags", "origin", "refs/heads/main");
  const mainCommit = git("rev-parse", "--verify", "FETCH_HEAD^{commit}");
  const remoteTags = readRemoteTags();
  const releases = [...remoteTags.keys()].flatMap(ref => {
    const tag = ref.slice("refs/tags/".length);
    try {
      return [{ tag, version: releaseVersion(tag) }];
    } catch {
      return [];
    }
  });
  const latest = releases.sort((left, right) => compareReleaseVersions(right.version, left.version))[0]?.tag;

  let prompts = linePrompts();
  try {
    const revision = await prompts.ask(`Commit to tag [origin/main at ${mainCommit.slice(0, 12)}]: `);
    const commit = revision ? git("rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`) : mainCommit;
    console.log(`Latest remote tag: ${latest ?? "none"}`);
    let tag;
    do {
      tag = (await prompts.ask(latest ? `Tag to publish [${latest}]: ` : "Tag to publish (required): ")) || latest;
      if (!tag) console.log("Enter a tag to continue.");
    } while (!tag);
    const version = releaseVersion(tag).split("-")[0];
    const ref = `refs/tags/${tag}`;
    const taggedCommit = remoteTags.get(`${ref}^{}`) ?? remoteTags.get(ref);
    if (taggedCommit && taggedCommit !== commit) throw new Error(`${tag} already points to another commit on GitHub.`);

    let selected;
    if (stdin.isTTY && stdout.isTTY) {
      prompts.close();
      selected = await pickPlatforms();
      prompts = linePrompts();
    } else {
      selected = await readPlatformNumbers(prompts.ask);
    }

    const desktop = selected.filter(platform => platform.input);
    const builds = desktop.length === desktopPlatforms.length
      ? [{ name: "All desktop platforms", workflow: desktopWorkflow }]
      : desktop.map(platform => ({ ...platform, workflow: desktopWorkflow }));
    const android = selected.find(platform => !platform.input);
    if (android) builds.push({ ...android, workflow: androidWorkflow });

    for (const workflow of new Set(builds.map(build => build.workflow))) {
      const definition = git("show", `${commit}:.github/workflows/${workflow}`);
      const isDesktop = workflow === desktopWorkflow;
      if (isDesktop && desktop.length !== desktopPlatforms.length && !/^ {6}platform:\s*$/m.test(definition)) {
        throw new Error("This commit does not support individual desktop platforms. Select all desktop platforms or choose a newer commit.");
      }
      const manifest = JSON.parse(git("show", `${commit}:${isDesktop ? "package.json" : "apps/mobile/app.json"}`));
      const appVersion = isDesktop ? manifest.version : manifest.expo?.version;
      if (version !== appVersion) throw new Error(`The tag must match the application version ${appVersion} at this commit.`);
    }

    const summary = git("show", "--no-patch", "--format=%s", commit);
    console.log(`\nRepository: ${repo}\nCommit: ${commit} ${summary}\nTag: ${tag}${taggedCommit ? " (already on GitHub)" : ""}\nPlatforms: ${selected.map(platform => platform.name).join(", ")}`);
    if (!/^y(?:es)?$/i.test(await prompts.ask("Publish the tag and start the selected builds? [y/N]: "))) {
      console.log("Release cancelled.");
      return;
    }

    if (taggedCommit) {
      const current = readRemoteTags(ref, `${ref}^{}`);
      if ((current.get(`${ref}^{}`) ?? current.get(ref)) !== commit) {
        throw new Error(`${tag} changed on GitHub after it was selected. Start again.`);
      }
    } else {
      git("push", "--no-follow-tags", "--", origin, `${commit}:${ref}`);
    }

    const failed = [];
    for (const { name, workflow, input } of builds) {
      const inputs = input ? { tag, platform: input } : { tag };
      try {
        const response = execFileSync("gh", [
          "api", `repos/${repo}/actions/workflows/${workflow}/dispatches`, "--hostname", "github.com",
          "--method", "POST", "--header", "X-GitHub-Api-Version: 2026-03-10", "--input", "-",
        ], { encoding: "utf8", input: JSON.stringify({ ref: tag, inputs }), stdio: ["pipe", "pipe", "inherit"] });
        const { html_url: link } = JSON.parse(response || "{}");
        if (!link) throw new Error("GitHub accepted the dispatch but returned no run link.");
        console.log(`${name} workflow started. ${link}`);
      } catch (error) {
        console.error(`${name}: ${error.message}`);
        failed.push(name);
      }
    }
    if (failed.length) throw new Error(`The tag is on GitHub. Check Actions before retrying ${failed.join(", ")} with ${tag} and ${commit}.`);
  } finally {
    prompts.close();
  }
}

try {
  await releaseBuild();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
