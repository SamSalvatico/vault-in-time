import { test } from "node:test";
import assert from "node:assert/strict";
import { createDrive } from "../packages/sync/src/drive.ts";
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
test("optional reply read treats only HTTP404 as absent", async () => {
  for (const status of [200, 404, 401, 500]) {
    const drive = createDrive(
      async () => "test-token",
      async () => new Response("test-reply", { status }),
    );
    if (status === 200)
      assert.equal(await drive.readOptional("reply"), "test-reply");
    else if (status === 404)
      assert.equal(await drive.readOptional("reply"), null);
    else await assert.rejects(() => drive.readOptional("reply"));
  }
});
test("Drive listing follows empty next pages and rejects partial or cyclic listings", async () => {
  let calls = 0;
  const drive = createDrive(
    async () => "test-token",
    async () =>
      ++calls === 1
        ? json({ files: [], nextPageToken: "next" })
        : json({
            files: [
              { id: "a", name: "batch", parents: ["folder"], size: "10" },
            ],
          }),
  );
  assert.equal((await drive.list("folder")).length, 1);
  assert.equal(calls, 2);
  await assert.rejects(
    () =>
      createDrive(
        async () => "t",
        async () => json({ files: [], incompleteSearch: true }),
      ).list("folder"),
    /incomplete/,
  );
  await assert.rejects(
    () =>
      createDrive(
        async () => "t",
        async () => json({ files: [], nextPageToken: "same" }),
      ).list("folder"),
    /repeated/,
  );
});
test("Drive accepts 10,000 files and stops at the first page over the limit", async () => {
  for (const extra of [false, true]) {
    let pages = 0;
    const drive = createDrive(async () => "test-token", async (url) => {
      assert.equal(new URL(url).searchParams.get("pageToken"), pages ? String(pages) : null);
      const current = pages++;
      assert.ok(current <= 10, "Drive requested a page after exceeding the limit");
      const files = Array.from({ length: current < 10 ? 1000 : 1 }, (_, index) => ({
        id: `file-${current}-${index}`, name: "batch", parents: ["folder"],
      }));
      return json({ files, ...(current < 9 || extra ? { nextPageToken: String(pages) } : {}) });
    });
    if (extra) await assert.rejects(drive.list("folder"), /too many files/);
    else assert.equal((await drive.list("folder")).length, 10_000);
    assert.equal(pages, extra ? 11 : 10);
  }
});
test("immutable upload retries only identical generated-ID content in the expected folder", async () => {
  let posts = 0;
  const drive = createDrive(
    async () => "token",
    async (url, init) => {
      if (init?.method === "POST") {
        posts++;
        return json({}, 409);
      }
      if (String(url).includes("alt=media"))
        return new Response("encrypted bytes");
      return json({
        id: "fixed-id",
        name: "batch",
        parents: ["folder"],
        mimeType: "application/octet-stream",
        size: "15",
      });
    },
  );
  await drive.createImmutable("fixed-id", "folder", "batch", "encrypted bytes");
  assert.equal(posts, 1);
  await assert.rejects(
    () =>
      drive.createImmutable("fixed-id", "folder", "batch", "different bytes"),
    /immutable/,
  );
  await assert.rejects(
    () =>
      drive.createImmutable(
        "fixed-id",
        "other-folder",
        "batch",
        "encrypted bytes",
      ),
    /folder/,
  );
});
test("Drive locates approval messages by scope and request independently of dataset files", async () => {
  const drive = createDrive(async () => "test-token", async (url) => {
    const query = new URL(url).searchParams.get("q") ?? "";
    assert.match(query, /key='financialLifeApproval' and value='scope'/);
    assert.match(query, /key='financialLifeApprovalRequest' and value='request-id'/);
    assert.match(query, /createdTime > '2026-12-06T00:00:00.000Z'/);
    return json({ files: [{ id: "approval-message" }] });
  });
  assert.deepEqual(await drive.listApprovals("scope", Date.UTC(2026, 11, 6), "request-id"), ["approval-message"]);
});

test("Drive retries an approval outside the dataset folder only if its tags and bytes match", async () => {
  const appProperties = {
    financialLifeApproval: "scope",
    financialLifeApprovalRequest: "request-id",
    financialLifeApprovalIndex: "1",
  };
  const bodies: string[] = [];
  const drive = createDrive(async () => "test-token", async (url, init) => {
    if (init?.method === "POST") {
      const body = String(init.body);
      bodies.push(body);
      const metadata = JSON.parse(body.split("\r\n")[3]!);
      assert.equal(metadata.id, "message-id");
      assert.deepEqual(metadata.appProperties, { ...appProperties, financialLifeApprovalRequest: bodies.length > 2 ? "another-request" : "request-id" });
      assert.equal(metadata.parents, undefined);
      return json({}, 409);
    }
    if (url.endsWith("alt=media")) return new Response("public approval bytes");
    return json({ id: "message-id", name: "Vault In Time Device Approval", mimeType: "application/octet-stream", parents: ["root"], appProperties });
  });
  await drive.writeApproval("message-id", "scope", "request-id", true, "public approval bytes");
  await drive.writeApproval("message-id", "scope", "request-id", true, "public approval bytes");
  assert.equal(bodies[0], bodies[1]);
  await assert.rejects(() => drive.writeApproval("message-id", "scope", "another-request", true, "public approval bytes"), /approval identity differs/);
});
test("Drive refuses malformed metadata, authorization errors and oversized downloads", async () => {
  await assert.rejects(
    () =>
      createDrive(
        async () => "t",
        async () => json({}, 401),
      ).list("folder"),
    /authorization/,
  );
  await assert.rejects(
    () =>
      createDrive(
        async () => "t",
        async () =>
          json({
            files: [{ id: "outside", name: "batch", parents: ["elsewhere"] }],
          }),
      ).list("folder"),
    /folder/,
  );
  await assert.rejects(
    () =>
      createDrive(
        async () => "t",
        async () =>
          new Response("x", { headers: { "Content-Length": "999999999" } }),
      ).read("file"),
    /large/,
  );
});
test("Drive generated IDs are checked before use and bearer tokens stay out of URLs", async () => {
  const urls: string[] = [];
  const drive = createDrive(
    async () => "private-test-token",
    async (url, init) => {
      urls.push(String(url));
      assert.equal(
        new Headers(init?.headers).get("Authorization"),
        "Bearer private-test-token",
      );
      return json({ ids: ["allocated-file"] });
    },
  );
  assert.equal(await drive.allocateId(), "allocated-file");
  assert.ok(urls.every((url) => !url.includes("private-test-token")));
});

test("a matching but trashed immutable file cannot satisfy an upload retry", async () => {
  const drive = createDrive(
    async () => "token",
    async (url, init) =>
      init?.method === "POST"
        ? json({}, 409)
        : String(url).includes("alt=media")
          ? new Response("same")
          : json({
              id: "id",
              name: "batch",
              parents: ["folder"],
              mimeType: "application/octet-stream",
              trashed: true,
            }),
  );
  await assert.rejects(
    () => drive.createImmutable("id", "folder", "batch", "same"),
    /trashed/,
  );
});

test("responses without Content-Length are bounded while streaming before the full body is buffered", async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(1024 * 1024));
    },
    cancel() {
      cancelled = true;
    },
  });
  await assert.rejects(
    () =>
      createDrive(
        async () => "t",
        async () => new Response(stream),
      ).read("file"),
    /large/,
  );
  assert.equal(cancelled, true);
});

test("folder discovery follows complete pages and includes renamed marked folders", async () => {
  const urls: URL[] = [];
  const folder = { id: "found", name: "Renamed", parents: ["root"], mimeType: "application/vnd.google-apps.folder", appProperties: { financialLifeSync: "1", financialLifeDataset: "dataset" } };
  const drive = createDrive(async () => "token", async (url) => {
    urls.push(new URL(url));
    return urls.length === 1 ? json({ files: [], nextPageToken: "next" }) : json({ files: [folder] });
  });
  assert.deepEqual(await drive.findFolders(), [folder]);
  assert.equal(urls[1]!.searchParams.get("pageToken"), "next");
  assert.match(urls[0]!.searchParams.get("q")!, /name = 'Financial Life'/);
  assert.match(urls[0]!.searchParams.get("q")!, /appProperties has/);
  assert.ok(urls[0]!.searchParams.get("fields")!.includes("appProperties"));
});

test("folder discovery rejects partial, cyclic, malformed and excessive results", async () => {
  const folder = { id: "folder", name: "Financial Life", parents: ["root"], mimeType: "application/vnd.google-apps.folder" };
  for (const response of [
    { files: [], incompleteSearch: true },
    { files: [], nextPageToken: "same" },
    { files: [{ ...folder, id: "invalid/id" }] },
    { files: [{ ...folder, appProperties: { financialLifeSync: 1 } }] },
    { files: Array.from({ length: 101 }, (_, n) => ({ ...folder, id: `folder${n}` })) },
  ]) {
    await assert.rejects(() => createDrive(async () => "token", async () => json(response)).findFolders());
  }
});

test("Drive account identity is private, stable metadata and must be nonempty and bounded", async () => {
  const drive = createDrive(async () => "token", async (url) => {
    const parsed = new URL(url);
    assert.equal(parsed.pathname, "/drive/v3/about");
    assert.equal(parsed.searchParams.get("fields"), "user(permissionId)");
    return json({ user: { permissionId: "stable-id" } });
  });
  assert.equal(await drive.accountId(), "stable-id");
  for (const permissionId of [undefined, "", " ", "x".repeat(201), 1]) {
    await assert.rejects(() => createDrive(async () => "token", async () => json({ user: { permissionId } })).accountId());
  }
});

test("Drive can read the signed-in email with the existing access token", async () => {
  const drive = createDrive(async () => "token", async (url, init) => {
    const parsed = new URL(url);
    assert.equal(parsed.pathname, "/drive/v3/about");
    assert.equal(parsed.searchParams.get("fields"), "user(emailAddress)");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer token");
    return json({ user: { emailAddress: "drive@example.com" } });
  });
  assert.equal(await drive.accountEmail(), "drive@example.com");
  const privateProfile = createDrive(async () => "token", async () => json({ user: {} }));
  assert.equal(await privateProfile.accountEmail(), null);
});

test("folder creation stores the dataset reservation and verifies it on retries", async () => {
  let body: any;
  const drive = createDrive(async () => "token", async (_url, init) => {
    body = JSON.parse(String(init?.body));
    return json({ id: "folder" });
  });
  await drive.createFolder("folder", "Financial Life", "dataset");
  assert.deepEqual(body.appProperties, { financialLifeSync: "1", financialLifeDataset: "dataset" });
  for (const appProperties of [{ financialLifeSync: "1" }, { financialLifeDataset: "dataset" }, { financialLifeSync: "1", financialLifeDataset: "different" }, { financialLifeSync: "0", financialLifeDataset: "dataset" }]) {
    const retry = createDrive(async () => "token", async (_url, init) => init?.method === "POST" ? json({}, 409) : json({ id: "folder", name: "Financial Life", parents: ["root"], mimeType: "application/vnd.google-apps.folder", appProperties }));
    await assert.rejects(() => retry.createFolder("folder", "Financial Life", "dataset"), /identity/);
  }
  await assert.rejects(() => drive.createFolder("folder", "Financial Life", ""));
});

test("folder retries retain compatibility with an existing unmarked desktop folder", async () => {
  const drive = createDrive(async () => "token", async (_url, init) =>
    init?.method === "POST"
      ? json({}, 409)
      : json({ id: "folder", name: "Financial Life", parents: ["root"], mimeType: "application/vnd.google-apps.folder" }),
  );
  await drive.createFolder("folder", "Financial Life", "existing-dataset");
});

test("folder discovery deduplicates repeated metadata independent of JSON key order", async () => {
  let page = 0;
  const drive = createDrive(async () => "token", async () => ++page === 1
    ? json({ files: [{ id: "folder", name: "Financial Life", parents: ["root"], mimeType: "application/vnd.google-apps.folder" }], nextPageToken: "next" })
    : json({ files: [{ name: "Financial Life", mimeType: "application/vnd.google-apps.folder", parents: ["root"], id: "folder" }] }));
  assert.equal((await drive.findFolders()).length, 1);
});
