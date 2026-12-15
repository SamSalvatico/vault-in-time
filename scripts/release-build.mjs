import { execFileSync } from "node:child_process";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline";
import { releaseVersion } from "./lib/release-asset.mjs";

const platforms = new Map([
  ["1", { name: "macOS", input: "macos" }],
  ["2", { name: "Windows", input: "windows" }],
  ["3", { name: "Ubuntu", input: "ubuntu" }],
  ["4", { name: "Android Play" }],
  ["5", { name: "All desktop platforms", input: "all" }],
]);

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

  const terminal = createInterface({ input: stdin, output: stdout });
  const answers = terminal[Symbol.asyncIterator]();
  async function ask(prompt) {
    terminal.setPrompt(prompt);
    terminal.prompt();
    const { done, value } = await answers.next();
    if (done) throw new Error("Input ended before the release was confirmed.");
    return value.trim();
  }

  try {
    const revision = await ask(`Commit to tag [origin/main at ${mainCommit.slice(0, 12)}]: `);
    const commit = revision ? git("rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`) : mainCommit;
    console.log(`Latest remote tag: ${latest ?? "none"}`);
    const tag = await ask("Tag to publish: ");
    const version = releaseVersion(tag).split("-")[0];
    const ref = `refs/tags/${tag}`;
    const taggedCommit = remoteTags.get(`${ref}^{}`) ?? remoteTags.get(ref);
    if (taggedCommit && taggedCommit !== commit) throw new Error(`${tag} already points to another commit on GitHub.`);

    console.log([...platforms].map(([key, { name }]) => `  ${key}. ${name}`).join("\n"));
    const platform = platforms.get(await ask("Platform: "));
    if (!platform) throw new Error("Choose a platform by number.");

    const desktop = Boolean(platform.input);
    const workflow = desktop ? "desktop-release.yml" : "android-play-release.yml";
    const definition = git("show", `${commit}:.github/workflows/${workflow}`);
    const singleDesktop = desktop && platform.input !== "all";
    if (singleDesktop && !/^ {6}platform:\s*$/m.test(definition)) {
      throw new Error("This commit does not support individual desktop platforms. Choose All desktop platforms or a newer commit.");
    }
    const manifest = JSON.parse(git("show", `${commit}:${desktop ? "package.json" : "apps/mobile/app.json"}`));
    const appVersion = desktop ? manifest.version : manifest.expo?.version;
    if (version !== appVersion) throw new Error(`The tag must match the application version ${appVersion} at this commit.`);

    const summary = git("show", "--no-patch", "--format=%s", commit);
    console.log(`\nRepository: ${repo}\nCommit: ${commit} ${summary}\nTag: ${tag}${taggedCommit ? " (already on GitHub)" : ""}\nPlatform: ${platform.name}`);
    if (!/^y(?:es)?$/i.test(await ask("Publish the tag and start the workflow? [y/N]: "))) {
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

    const inputs = { tag };
    if (singleDesktop) inputs.platform = platform.input;
    let response;
    try {
      response = execFileSync("gh", [
        "api", `repos/${repo}/actions/workflows/${workflow}/dispatches`, "--hostname", "github.com",
        "--method", "POST", "--header", "X-GitHub-Api-Version: 2026-03-10", "--input", "-",
      ], { encoding: "utf8", input: JSON.stringify({ ref: tag, inputs }), stdio: ["pipe", "pipe", "inherit"] });
    } catch (error) {
      throw new Error(`The tag is on GitHub. Check Actions before retrying with ${tag} and ${commit}. ${error.message}`);
    }
    const { html_url: link } = JSON.parse(response || "{}");
    if (!link) throw new Error("GitHub accepted the dispatch but returned no run link. Check the Actions tab.");
    console.log(`Workflow started. ${link}`);
  } finally {
    terminal.close();
  }
}

try {
  await releaseBuild();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
