import path from "node:path";

import type { DuckDBInstance } from "@duckdb/node-api";
import type { Logger } from "@logtape/logtape";

import { DuckDatabaseManager } from "../manager/database/duck-database-manager.ts";
import { withNewConnection } from "../utils/with-new-connection.ts";

type Attachment = {
  alias: string;
  users: number;
  attaching: Promise<void>;
  detaching?: Promise<void> | undefined;
};

// DuckDB refuses to attach a file twice in the same instance
const attachments = new WeakMap<DuckDBInstance, Map<string, Attachment>>();

export type FileAttachment = {
  alias: string;
  /**
   * Detach the file, unless another user still needs it.
   * @throws {unknown} when it can't be detached, it can be called again
   */
  release: () => Promise<void>;
};

/**
 * Attach a database file to an instance, or use the attachment of another
 * caller: the file is detached with its last user.
 *
 * On its own connection: DuckDB undoes an `ATTACH` when the transaction it's
 * run in rolls back, the other users would lose the file.
 *
 * @throws {unknown} when the file can't be attached
 */
export const attachSharedFile = async (params: {
  instance: DuckDBInstance;
  file: string;
  /** Used when the file isn't attached yet. */
  alias: string;
  logger: Logger;
}): Promise<FileAttachment> => {
  const { instance, file, alias, logger } = params;
  const runOnManager = async (
    fn: (manager: DuckDatabaseManager) => Promise<unknown>
  ): Promise<void> => {
    await withNewConnection(
      instance,
      async (conn) => await fn(new DuckDatabaseManager(conn, { logger }))
    );
  };
  const key = path.resolve(/*turbopackIgnore: true*/ file);
  let files = attachments.get(instance);
  if (files === undefined) {
    files = new Map();
    attachments.set(instance, files);
  }
  const attached = files;

  const share = (attachment: Attachment): FileAttachment => {
    attachment.users++;
    let released = false;
    return {
      alias: attachment.alias,
      release: async () => {
        if (released) {
          return;
        }
        released = true;
        attachment.users--;
        if (attachment.users > 0) {
          return;
        }
        const detaching = runOnManager(async (manager) => {
          // the user might have done it
          if (await manager.isAttached(attachment.alias)) {
            await manager.detach(attachment.alias);
          }
        });
        attachment.detaching = detaching;
        try {
          await detaching;
          attached.delete(key);
        } catch (error) {
          released = false;
          attachment.users++;
          throw error;
        } finally {
          attachment.detaching = undefined;
        }
      },
    };
  };

  for (;;) {
    const current = attached.get(key);
    if (current === undefined) {
      const created: Attachment = {
        alias,
        users: 0,
        attaching: runOnManager(
          async (manager) =>
            await manager.attachIfNotExists({
              type: "filesystem",
              path: file,
              alias,
            })
        ),
      };
      attached.set(key, created);
      try {
        // oxlint-disable-next-line no-await-in-loop -- returns or throws
        await created.attaching;
      } catch (error) {
        attached.delete(key);
        throw error;
      }
      return share(created);
    }
    try {
      // oxlint-disable-next-line no-await-in-loop -- the state changes meanwhile
      await (current.detaching ?? current.attaching);
    } catch {
      // the error of another caller: try with our own connection
    }
    if (attached.get(key) === current && current.detaching === undefined) {
      return share(current);
    }
  }
};
