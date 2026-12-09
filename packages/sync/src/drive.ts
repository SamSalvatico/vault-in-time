import { canonical, MAX_BYTES } from "./protocol.ts";
import { isTemporaryStatus, syncFetch, TemporarySyncError } from "./network.ts";
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const MAX_FOLDER_FILES = 10_000;
export const MAX_APPROVAL_BYTES = 16_384;
export type DriveFile = {
  id: string;
  name: string;
  parents: string[];
  mimeType?: string;
  size?: string;
  trashed?: boolean;
  version?: string;
  md5Checksum?: string;
  appProperties?: Record<string, string>;
};
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const root = "https://www.googleapis.com/drive/v3/";
const identifier = (id: string) => {
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(id))
    throw new Error("Drive: invalid file identity");
  return id;
};
export function createDrive(
  getToken: () => Promise<string>,
  fetcher: Fetch = fetch,
) {
  async function request(
    path: string,
    init: RequestInit = {},
    conflict = false,
    maxBytes = 2 * MAX_BYTES + 10000,
  ) {
    const token = await getToken();
    if (!token) throw new Error("Drive authorization is required");
    const controller = new AbortController(),
      timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const headers = new Headers(init.headers);
      headers.set("Authorization", "Bearer " + token);
      const response = await syncFetch(
        fetcher,
        path.startsWith("https://") ? path : root + path,
        { ...init, headers, signal: controller.signal },
      );
      const forbidden = response.status === 403;
      const authorizationError = () => new Error("Drive authorization failed. Sign in and grant Drive access again.");
      if (response.status === 401) throw authorizationError();
      if (response.status === 409 && conflict)
        return { conflict: true, text: "" };
      if (isTemporaryStatus(response.status))
        throw new TemporarySyncError(`Drive request failed (HTTP ${response.status}). Pending changes were retained.`);
      if (!response.ok && !forbidden)
        throw Object.assign(
          new Error(
            `Drive request failed (HTTP ${response.status}); retry without discarding local changes`,
          ),
          { status: response.status },
        );
      const limit = forbidden ? 16_384 : maxBytes;
      if (Number(response.headers.get("Content-Length")) > limit)
        throw new Error("Drive content is too large");
      if (forbidden && !response.body?.getReader) throw authorizationError();
      if (!response.body?.getReader)
        throw new Error(
          "Drive requires streaming responses. Use the native verification build.",
        );
      const reader = response.body.getReader(),
        chunks: Uint8Array[] = [],
        decoder = new TextDecoder("utf-8", { fatal: true });
      let length = 0,
        text = "";
      try {
        while (true) {
          const { done, value } = await reader.read().catch((error) => {
            throw new TemporarySyncError("The Drive download was interrupted. Pending changes were retained.", { cause: error });
          });
          if (done) break;
          length += value.byteLength;
          if (length > limit) {
            await reader.cancel();
            throw new Error("Drive content is too large");
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      for (const chunk of chunks)
        text += decoder.decode(chunk, { stream: true });
      text += decoder.decode();
      if (forbidden) {
        let errors: unknown;
        try { errors = JSON.parse(text)?.error?.errors; } catch { throw authorizationError(); }
        if (Array.isArray(errors) && errors.some((item) =>
          item?.reason === "rateLimitExceeded" || item?.reason === "userRateLimitExceeded"))
          throw new TemporarySyncError("Google Drive is limiting requests. Pending changes were retained.");
        throw authorizationError();
      }
      return { conflict: false, text };
    } catch (error) {
      if (controller.signal.aborted)
        throw new TemporarySyncError("Drive request timed out; retry the same operation");
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
  const json = async (path: string, init?: RequestInit) =>
    JSON.parse((await request(path, init)).text);
  async function metadata(id: string): Promise<DriveFile> {
    const value = await json(
      `files/${identifier(id)}?fields=id,name,parents,mimeType,size,trashed,appProperties`,
    );
    if (
      value.id !== id ||
      typeof value.name !== "string" ||
      !Array.isArray(value.parents) ||
      value.parents.some((p: unknown) => typeof p !== "string")
    )
      throw new Error("Drive: malformed file metadata");
    return value;
  }
  async function read(id: string): Promise<string> {
    return (await request(`files/${identifier(id)}?alt=media`)).text;
  }
  async function readOptional(id: string): Promise<string | null> {
    try {
      return await read(id);
    } catch (error) {
      if (error instanceof Error && "status" in error && error.status === 404)
        return null;
      throw error;
    }
  }
  async function allocateId(): Promise<string> {
    const value = await json(
      "files/generateIds?count=1&space=drive&type=files",
    );
    if (
      !Array.isArray(value.ids) ||
      value.ids.length !== 1 ||
      typeof value.ids[0] !== "string"
    )
      throw new Error("Drive: no generated file ID");
    return identifier(value.ids[0]);
  }
  async function accountId(): Promise<string> {
    const value = await json("about?fields=user(permissionId)");
    const id = value?.user?.permissionId;
    if (typeof id !== "string" || !id.trim() || id.length > 200)
      throw new Error("Drive: invalid account identity");
    return id;
  }
  async function accountEmail(): Promise<string | null> {
    const value = await json("about?fields=user(emailAddress)");
    const email = value?.user?.emailAddress;
    return typeof email === "string" && email.length <= 254 ? email.trim() || null : null;
  }
  async function findFolders(): Promise<DriveFile[]> {
    const folders = new Map<string, DriveFile>(),
      seen = new Set<string>();
    let token = "";
    for (let page = 0; page < 100; page++) {
      const params = new URLSearchParams({
        q: "trashed = false and mimeType = 'application/vnd.google-apps.folder' and (name = 'Financial Life' or appProperties has { key='financialLifeSync' and value='1' })",
        spaces: "drive",
        pageSize: "1000",
        fields:
          "files(id,name,parents,mimeType,trashed,appProperties),nextPageToken,incompleteSearch",
      });
      if (token) params.set("pageToken", token);
      const value = await json("files?" + params);
      if (value.incompleteSearch)
        throw new Error(
          "Drive listing is incomplete; local data remains unchanged",
        );
      if (!Array.isArray(value.files))
        throw new Error("Drive: invalid folder discovery listing");
      for (const file of value.files) {
        if (
          !file ||
          typeof file.id !== "string" ||
          typeof file.name !== "string" ||
          file.mimeType !== "application/vnd.google-apps.folder" ||
          file.trashed ||
          !Array.isArray(file.parents) ||
          file.parents.some((parent: unknown) => typeof parent !== "string") ||
          (file.appProperties !== undefined &&
            (!file.appProperties ||
              typeof file.appProperties !== "object" ||
              Array.isArray(file.appProperties) ||
              Object.values(file.appProperties).some(
                (item) => typeof item !== "string",
              ))) ||
          (file.name !== "Financial Life" &&
            file.appProperties?.financialLifeSync !== "1")
        )
          throw new Error("Drive: invalid folder discovery listing");
        identifier(file.id);
        const old = folders.get(file.id);
        if (old && canonical(old) !== canonical(file))
          throw new Error("Drive: conflicting folder discovery listing");
        folders.set(file.id, file);
        if (folders.size > 100)
          throw new Error(
            "Drive: too many sync folders; local data remains unchanged",
          );
      }
      if (value.nextPageToken === undefined || value.nextPageToken === "")
        return [...folders.values()];
      if (
        typeof value.nextPageToken !== "string" ||
        seen.has(value.nextPageToken)
      )
        throw new Error("Drive: repeated or invalid listing page token");
      seen.add(value.nextPageToken);
      token = value.nextPageToken;
    }
    throw new Error("Drive: too many listing pages");
  }
  async function list(folderId: string): Promise<DriveFile[]> {
    identifier(folderId);
    const files: DriveFile[] = [],
      seen = new Set<string>();
    let token = "";
    for (let page = 0; page < 10000; page++) {
      const params = new URLSearchParams({
        q: `'${folderId}' in parents and trashed = false`,
        spaces: "drive",
        pageSize: "1000",
        fields:
          "files(id,name,parents,mimeType,size,version,md5Checksum),nextPageToken,incompleteSearch",
      });
      if (token) params.set("pageToken", token);
      const value = await json("files?" + params);
      if (value.incompleteSearch)
        throw new Error(
          "Drive listing is incomplete; local data remains unchanged",
        );
      if (!Array.isArray(value.files)) throw new Error("Drive: invalid folder listing");
      if (files.length + value.files.length > MAX_FOLDER_FILES)
        throw new Error("Drive: too many files in the sync folder; local data remains unchanged");
      if (
        value.files.some(
          (f: any) =>
            !f ||
            typeof f.id !== "string" ||
            typeof f.name !== "string" ||
            (f.version !== undefined &&
              (typeof f.version !== "string" ||
                !/^\d{1,64}$/.test(f.version))) ||
            (f.md5Checksum !== undefined &&
              (typeof f.md5Checksum !== "string" ||
                !/^[a-f0-9]{32}$/i.test(f.md5Checksum))) ||
            !Array.isArray(f.parents) ||
            !f.parents.includes(folderId),
        )
      )
        throw new Error("Drive: invalid folder listing");
      files.push(...value.files);
      if (value.nextPageToken === undefined || value.nextPageToken === "")
        return files;
      if (
        typeof value.nextPageToken !== "string" ||
        seen.has(value.nextPageToken)
      )
        throw new Error("Drive: repeated or invalid listing page token");
      seen.add(value.nextPageToken);
      token = value.nextPageToken;
    }
    throw new Error("Drive: too many listing pages");
  }
  async function createFolder(id: string, name: string, datasetId?: string, lineageId?: string) {
    identifier(id);
    if (
      datasetId !== undefined &&
      (!datasetId.trim() || datasetId.length > 200)
    )
      throw new Error("Drive: invalid dataset identity");
    const response = await request(
      "files?fields=id",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          name,
          mimeType: "application/vnd.google-apps.folder",
          ...(datasetId === undefined
            ? {}
            : {
                appProperties: {
                  financialLifeSync: "1",
                  financialLifeDataset: datasetId,
                  ...(lineageId ? { financialLifeLineage: lineageId } : {}),
                },
              }),
        }),
      },
      true,
    );
    if (response.conflict) {
      const old = await metadata(id);
      if (old.trashed) throw new Error("Drive: retry folder is trashed");
      if (
        old.name !== name ||
        old.mimeType !== "application/vnd.google-apps.folder" ||
        (lineageId !== undefined && old.appProperties?.financialLifeLineage !== lineageId) ||
        (datasetId !== undefined &&
          (old.appProperties?.financialLifeSync !== undefined ||
            old.appProperties?.financialLifeDataset !== undefined) &&
          (old.appProperties?.financialLifeSync !== "1" ||
            old.appProperties?.financialLifeDataset !== datasetId))
      )
        throw new Error("Drive: immutable folder identity mismatch");
    } else if (JSON.parse(response.text).id !== id)
      throw new Error("Drive: created folder identity mismatch");
  }
  async function archiveFolder(source: { folderId: string; datasetId: string }, targetId: string) {
    const folder = await metadata(source.folderId);
    if (folder.trashed || folder.mimeType !== "application/vnd.google-apps.folder")
      throw new Error("Drive: the old sync folder is unavailable");
    const properties = folder.appProperties;
    if (properties?.financialLifeArchivedFor === targetId && properties.financialLifeDataset === source.datasetId) return;
    if ((folder.name !== "Financial Life" && properties?.financialLifeSync !== "1") ||
        (properties?.financialLifeDataset && properties.financialLifeDataset !== source.datasetId))
      throw new Error("Drive: the old sync folder changed");
    const updated = await json(`files/${identifier(source.folderId)}?fields=id`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Vault In Time — archived sync history",
        appProperties: { financialLifeSync: null, financialLifeDataset: source.datasetId, financialLifeArchivedFor: targetId },
      }),
    });
    if (updated.id !== source.folderId) throw new Error("Drive: could not verify the archived folder");
  }
  async function trashArchivedFolder(source: { folderId: string; datasetId: string }, targetId: string) {
    const folder = await metadata(source.folderId);
    if (folder.mimeType !== "application/vnd.google-apps.folder" ||
        folder.appProperties?.financialLifeSync === "1" ||
        folder.appProperties?.financialLifeDataset !== source.datasetId ||
        folder.appProperties?.financialLifeArchivedFor !== targetId)
      throw new Error("Drive: the selected folder is no longer the archived sync history");
    if (folder.trashed) return;
    const updated = await json(`files/${identifier(source.folderId)}?fields=id`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trashed: true }),
    });
    if (updated.id !== source.folderId) throw new Error("Drive: could not verify the folder moved to Trash");
  }
  async function trashEmptyRotationFolder(sourceId: string, target: { folderId: string; datasetId: string }, lineageId: string) {
    if (sourceId === target.folderId) throw new Error("Drive: the active folder cannot be removed");
    const folder = await metadata(target.folderId);
    if (folder.mimeType !== "application/vnd.google-apps.folder" ||
        folder.appProperties?.financialLifeDataset !== target.datasetId ||
        folder.appProperties.financialLifeLineage !== lineageId)
      throw new Error("Drive: the unfinished rotation folder changed");
    if (folder.trashed) return;
    if ((await list(target.folderId)).length)
      throw new Error("Drive: the unfinished rotation folder contains data and was kept");
    const updated = await json(`files/${identifier(target.folderId)}?fields=id`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trashed: true }),
    });
    if (updated.id !== target.folderId) throw new Error("Drive: could not verify cleanup of the unfinished rotation");
  }
  async function createImmutable(
    id: string,
    folderId: string,
    name: string,
    content: string,
  ) {
    identifier(id);
    identifier(folderId);
    if (content.length > 2 * MAX_BYTES + 10000)
      throw new Error("Drive content is too large");
    if (!name || name.length > 255) throw new Error("Drive: invalid file name");
    return createBlob(id, name, content, { parents: [folderId] }, async (old) => {
      if (!old.parents.includes(folderId)) throw new Error("Drive: immutable file belongs to another folder");
      return read(id);
    });
  }
  async function createBlob(
    id: string,
    name: string,
    content: string,
    fields: { parents: string[] } | { appProperties: Record<string, string> },
    readRetry: (old: DriveFile) => Promise<string>,
  ) {
    const meta = JSON.stringify({ id, name, mimeType: "application/octet-stream", ...fields });
    // The boundary cannot occur in either part. A retry sends the same bytes and file ID.
    let boundary = "financial-life-batch";
    while (content.includes(boundary) || meta.includes(boundary)) boundary += "x";
    const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n${content}\r\n--${boundary}--`;
    const response = await request(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
      {
        method: "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body,
      },
      true,
    );
    if (response.conflict) {
      const old = await metadata(id);
      if (old.trashed) throw new Error("Drive: immutable file is trashed");
      if (
        old.name !== name ||
        old.mimeType !== "application/octet-stream" ||
        (await readRetry(old)) !== content
      )
        throw new Error("Drive: immutable retry content differs");
    } else if (JSON.parse(response.text).id !== id)
      throw new Error("Drive: created file identity mismatch");
  }
  async function readApproval(id: string) {
    return (await request(`files/${identifier(id)}?alt=media`, {}, false, MAX_APPROVAL_BYTES)).text;
  }
  async function writeApproval(id: string, scope: string, requestId: string, index: boolean, content: string) {
    identifier(id);
    identifier(scope);
    identifier(requestId);
    if (new TextEncoder().encode(content).length > MAX_APPROVAL_BYTES) throw new Error("Drive: approval message is too large");
    const appProperties = {
      financialLifeApproval: scope,
      financialLifeApprovalRequest: requestId,
      financialLifeApprovalIndex: index ? "1" : "0",
    };
    return createBlob(id, "Vault In Time Device Approval", content, { appProperties }, async (old) => {
      if (Object.entries(appProperties).some(([key, value]) => old.appProperties?.[key] !== value))
        throw new Error("Drive: immutable approval identity differs");
      return readApproval(id);
    });
  }
  async function listApprovals(scope: string, since: number, requestId?: string) {
    const match = (key: string, value: string) => `appProperties has { key='${key}' and value='${identifier(value)}' }`;
    const q = [
      "trashed = false",
      `createdTime > '${new Date(since).toISOString()}'`,
      match("financialLifeApproval", scope),
      requestId ? match("financialLifeApprovalRequest", requestId) : match("financialLifeApprovalIndex", "1"),
    ].join(" and ");
    return listAppFiles(q, "device approval");
  }
  async function listAppFiles(q: string, label: string) {
    const ids = new Set<string>(), cursors = new Set<string>();
    let token = "";
    for (let page = 0; page < 4; page++) {
      const params = new URLSearchParams({ q, spaces: "drive", pageSize: "100", fields: "files(id),nextPageToken,incompleteSearch" });
      if (token) params.set("pageToken", token);
      const value = await json("files?" + params);
      if (value.incompleteSearch && label === "pricing key") throw new TemporarySyncError("Drive pricing key listing is incomplete.");
      if (value.incompleteSearch || !Array.isArray(value.files)) throw new Error(`Drive: incomplete ${label} listing`);
      for (const file of value.files) {
        if (typeof file?.id !== "string") throw new Error(`Drive: malformed ${label} listing`);
        ids.add(identifier(file.id));
      }
      if (value.nextPageToken === undefined || value.nextPageToken === "") return [...ids];
      if (typeof value.nextPageToken !== "string" || cursors.has(value.nextPageToken))
        throw new Error(`Drive: invalid ${label} page token`);
      cursors.add(value.nextPageToken);
      token = value.nextPageToken;
    }
    throw new Error(`Drive: too many ${label} files`);
  }
  function listPricingKeys(scope: string) {
    return listAppFiles(`trashed = false and appProperties has { key='financialLifePricingKey' and value='${identifier(scope)}' }`, "pricing key");
  }
  async function readPricingKey(id: string) {
    const result = await request(`files/${identifier(id)}?alt=media`, {}, false, MAX_APPROVAL_BYTES);
    return result.text;
  }
  function writePricingKey(id: string, scope: string, content: string) {
    if (new TextEncoder().encode(content).length > MAX_APPROVAL_BYTES) throw new Error("Drive: pricing key record is too large");
    const appProperties = { financialLifePricingKey: identifier(scope) };
    return createBlob(identifier(id), "Vault In Time Pricing Key", content, { appProperties }, async (old) => {
      if (old.appProperties?.financialLifePricingKey !== scope)
        throw new Error("Drive: immutable pricing key identity differs");
      return readPricingKey(id);
    });
  }
  async function retirePricingKey(id: string, content: string) {
    await json(`https://www.googleapis.com/upload/drive/v3/files/${identifier(id)}?uploadType=media&fields=id`, {
      method: "PATCH", headers: { "Content-Type": "application/octet-stream" }, body: content,
    });
  }
  return {
    allocateId,
    accountId,
    accountEmail,
    findFolders,
    list,
    read,
    readOptional,
    metadata,
    createFolder,
    archiveFolder,
    trashArchivedFolder,
    trashEmptyRotationFolder,
    createImmutable,
    listApprovals,
    readApproval,
    writeApproval,
    listPricingKeys,
    readPricingKey,
    writePricingKey,
    retirePricingKey,
  };
}
