import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/release-build.mjs", import.meta.url));
const remote = "https://github.com/SamSalvatico/vault-in-time.git";

function releaseFixture(t: TestContext, platformInput = true, releaseTags = true) {
  const directory = mkdtempSync(join(tmpdir(), "release-build-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const origin = join(directory, "origin.git");
  const checkout = join(directory, "checkout");
  const bin = join(directory, "bin");
  const calls = join(directory, "gh-arguments.json");
  mkdirSync(checkout);
  mkdirSync(bin);
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: checkout, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  git("init", "--bare", origin);
  git("init", "--initial-branch=main");
  git("config", "user.name", "Release Test");
  git("config", "user.email", "release@example.com");
  git("config", "core.hooksPath", bin);
  git("config", "commit.gpgsign", "false");
  git("config", `url.${origin}.insteadOf`, remote);
  git("remote", "add", "origin", remote);

  mkdirSync(join(checkout, ".github/workflows"), { recursive: true });
  mkdirSync(join(checkout, "apps/mobile"), { recursive: true });
  writeFileSync(join(checkout, "package.json"), '{"version":"0.1.0"}\n');
  writeFileSync(join(checkout, "apps/mobile/app.json"), '{"expo":{"version":"0.1.0"}}\n');
  writeFileSync(join(checkout, ".github/workflows/desktop-release.yml"), platformInput
    ? "on:\n  workflow_dispatch:\n    inputs:\n      platform:\n        type: choice\njobs: {}\n"
    : "on:\n  workflow_dispatch:\n    inputs:\n      tag:\n        type: string\njobs: {}\n");
  writeFileSync(join(checkout, ".github/workflows/android-play-release.yml"), "on: workflow_dispatch\njobs: {}\n");
  git("add", ".github", "package.json", "apps");
  git("commit", "-m", "Add release workflows");
  const firstCommit = git("rev-parse", "HEAD");
  if (releaseTags) {
    git("tag", "v0.1.0-rc.9");
    git("tag", "v0.1.0-rc.10");
  }
  git("tag", "zz-internal-checkpoint");
  git("commit", "--allow-empty", "-m", "New main commit");
  const mainCommit = git("rev-parse", "HEAD");
  git("push", "origin", "main", "--tags");
  git("tag", "-a", "local-only-annotated", "-m", "Keep this tag local", firstCommit);
  git("config", "push.followTags", "true");

  writeFileSync(join(bin, "gh"), `#!/usr/bin/env node
    const { execFileSync } = require("node:child_process");
    const { appendFileSync, existsSync, readFileSync } = require("node:fs");
    const args = process.argv.slice(2);
    const payload = JSON.parse(readFileSync(0, "utf8"));
    if (!args.includes("X-GitHub-Api-Version: 2026-03-10")) process.exit(1);
    execFileSync("git", ["ls-remote", "--exit-code", "origin", "refs/tags/" + payload.ref]);
    const failure = process.env.RELEASE_TEST_DISPATCH_FAILS;
    if (failure === "1" || failure === payload.inputs.platform) process.exit(1);
    const calls = process.env.RELEASE_TEST_GH_ARGUMENTS;
    const id = 123 + (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\\n").length : 0);
    appendFileSync(calls, JSON.stringify({ endpoint: args[1], payload }) + "\\n");
    console.log(JSON.stringify({ workflow_run_id: id,
      run_url: "https://api.github.com/repos/SamSalvatico/vault-in-time/actions/runs/" + id,
      html_url: "https://github.com/SamSalvatico/vault-in-time/actions/runs/" + id }));
  `, { mode: 0o755 });

  const dispatches = () => existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
  return {
    firstCommit,
    mainCommit,
    run(answers: string[], dispatchFails: boolean | string = false) {
      return spawnSync(process.execPath, [script], {
        cwd: checkout, encoding: "utf8", timeout: 5000,
        input: answers.join("\n") + "\n",
        env: { ...process.env, PATH: bin + delimiter + process.env.PATH,
          RELEASE_TEST_GH_ARGUMENTS: calls, RELEASE_TEST_DISPATCH_FAILS: dispatchFails === true ? "1" : dispatchFails || "" },
      });
    },
    remoteTag(tag: string) {
      return git("ls-remote", "--refs", "origin", `refs/tags/${tag}`).split("\t")[0];
    },
    publishTag(tag: string) {
      git("push", "--no-follow-tags", "origin", `${firstCommit}:refs/tags/${tag}`);
    },
    dispatches,
    dispatched: () => dispatches().at(-1),
  };
}

// The CLI replaces only the external GitHub dispatch boundary with an executable fixture.
const unix = { skip: process.platform === "win32" };

test("publishes the chosen commit and dispatches its tag for macOS", unix, t => {
  const release = releaseFixture(t);
  const result = release.run(["HEAD~1", "v0.1.0-rc.11", "1", "y"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Latest remote tag: v0\.1\.0-rc\.10/);
  assert.match(result.stdout, /actions\/runs\/123/);
  assert.equal(release.remoteTag("v0.1.0-rc.11"), release.firstCommit);
  assert.deepEqual(release.dispatched(), {
    endpoint: "repos/SamSalvatico/vault-in-time/actions/workflows/desktop-release.yml/dispatches",
    payload: { ref: "v0.1.0-rc.11", inputs: { tag: "v0.1.0-rc.11", platform: "macos" } },
  });
});

test("declining confirmation publishes no tag and starts no workflow", unix, t => {
  const release = releaseFixture(t);
  const result = release.run(["", "v0.1.0-rc.11", "1", "n"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(release.remoteTag("v0.1.0-rc.11"), "");
  assert.equal(release.dispatched(), undefined);
});

test("publishing a tag does not push other local annotated tags", unix, t => {
  const release = releaseFixture(t);
  const result = release.run(["HEAD~1", "v0.1.0-rc.11", "1", "y"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(release.remoteTag("v0.1.0-rc.11"), release.firstCommit);
  assert.equal(release.remoteTag("local-only-annotated"), "");
});

test("the newest version can be a tag without the optional v prefix", unix, t => {
  const release = releaseFixture(t);
  release.publishTag("1.0.0");
  release.publishTag("v1.0.0-rc.1");
  const result = release.run(["", "v0.1.0-rc.11", "1", "n"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Latest remote tag: 1\.0\.0\n/);
});

test("pressing Enter reuses the latest release tag at its existing commit", unix, t => {
  const release = releaseFixture(t);
  const result = release.run(["HEAD~1", "", "1", "y"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Tag to publish \[v0\.1\.0-rc\.10\]/);
  assert.equal(release.dispatched().payload.ref, "v0.1.0-rc.10");
});

test("an empty tag prompts again when the repository has no release tags", unix, t => {
  const release = releaseFixture(t, true, false);
  const result = release.run(["", "", "v0.1.0-rc.1", "1", "y"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Enter a tag to continue/);
  assert.equal(release.remoteTag("v0.1.0-rc.1"), release.mainCommit);
});

test("selected desktop and Android platforms start only their requested builds", unix, t => {
  const release = releaseFixture(t);
  const result = release.run(["", "v0.1.0-rc.11", "1,3,4", "y"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Platforms: macOS, Ubuntu, Android Play/);
  assert.deepEqual(release.dispatches().map(({ endpoint, payload }) => [endpoint.split("/").at(-2), payload]), [
    ["desktop-release.yml", { ref: "v0.1.0-rc.11", inputs: { tag: "v0.1.0-rc.11", platform: "macos" } }],
    ["desktop-release.yml", { ref: "v0.1.0-rc.11", inputs: { tag: "v0.1.0-rc.11", platform: "ubuntu" } }],
    ["android-play-release.yml", { ref: "v0.1.0-rc.11", inputs: { tag: "v0.1.0-rc.11" } }],
  ]);
  assert.match(result.stdout, /actions\/runs\/125/);
});

test("a failed platform dispatch still starts the remaining selected builds", unix, t => {
  const release = releaseFixture(t);
  const result = release.run(["", "v0.1.0-rc.11", "1,3", "y"], "macos");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Check Actions before retrying macOS/);
  assert.equal(release.dispatched().payload.inputs.platform, "ubuntu");
  assert.equal(release.remoteTag("v0.1.0-rc.11"), release.mainCommit);
});

test("a tag on another commit cannot be replaced", unix, t => {
  const release = releaseFixture(t);
  const result = release.run(["", "v0.1.0-rc.10", "1", "y"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /already points to another commit/);
  assert.equal(release.remoteTag("v0.1.0-rc.10"), release.firstCommit);
  assert.equal(release.dispatched(), undefined);
});

test("the tag version must match the selected platform at the chosen commit", unix, t => {
  const release = releaseFixture(t);
  const result = release.run(["", "v1.0.0-rc.1", "4", "y"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /tag must match the application version 0\.1\.0/i);
  assert.equal(release.remoteTag("v1.0.0-rc.1"), "");
  assert.equal(release.dispatched(), undefined);
});

test("a failed Android dispatch can retry its existing tag at the same commit", unix, t => {
  const release = releaseFixture(t);
  const input = ["", "v0.1.0-rc.11", "4", "y"];
  const failed = release.run(input, true);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /tag is on GitHub/i);
  assert.equal(release.remoteTag("v0.1.0-rc.11"), release.mainCommit);
  assert.equal(release.dispatched(), undefined);

  const retried = release.run(input);
  assert.equal(retried.status, 0, retried.stderr);
  assert.deepEqual(release.dispatched(), {
    endpoint: "repos/SamSalvatico/vault-in-time/actions/workflows/android-play-release.yml/dispatches",
    payload: { ref: "v0.1.0-rc.11", inputs: { tag: "v0.1.0-rc.11" } },
  });
});

test("older desktop workflows allow all desktop platforms and reject individual platforms", unix, t => {
  const release = releaseFixture(t, false);
  const rejected = release.run(["", "v0.1.0-rc.11", "1", "y"]);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /does not support individual desktop platforms/);
  assert.equal(release.remoteTag("v0.1.0-rc.11"), "");

  const accepted = release.run(["", "v0.1.0-rc.11", "5", "y"]);
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.deepEqual(release.dispatched(), {
    endpoint: "repos/SamSalvatico/vault-in-time/actions/workflows/desktop-release.yml/dispatches",
    payload: { ref: "v0.1.0-rc.11", inputs: { tag: "v0.1.0-rc.11" } },
  });
});
