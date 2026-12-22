import path from "node:path";

import type { DuckDBInstance } from "@duckdb/node-api";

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
   * @throws {unknown} the error of `detach`, it can be called again
   */
  release: (detach: (alias: string) => Promise<void>) => Promise<void>;
};

/**
 * Attach a database file to an instance, or use the attachment of another
 * caller: the file is detached with its last user.
 *
 * @throws {unknown} the error of `attach`
 */
export const attachSharedFile = async (params: {
  instance: DuckDBInstance;
  file: string;
  /** Used when the file isn't attached yet. */
  alias: string;
  attach: (alias: string) => Promise<unknown>;
}): Promise<FileAttachment> => {
  const { instance, file, alias, attach } = params;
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
      release: async (detach) => {
        if (released) {
          return;
        }
        released = true;
        attachment.users--;
        if (attachment.users > 0) {
          return;
        }
        const detaching = detach(attachment.alias);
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
        attaching: (async () => {
          await attach(alias);
        })(),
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
