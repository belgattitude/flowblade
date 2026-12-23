import { afterEach, describe, expect, it, vi } from "vitest";

const importWithout = async (name: "tarn" | "tedious") => {
  vi.resetModules();
  vi.doMock(name, () => {
    throw new Error(`Cannot find package '${name}'`);
  });
  const [{ Kysely }, sourceKysely] = await Promise.all([
    import("kysely"),
    import("../index.ts"),
  ]);
  return { Kysely, ...sourceKysely };
};

describe("without the packages of SQL Server", () => {
  afterEach(() => {
    vi.doUnmock("tarn");
    vi.doUnmock("tedious");
    vi.resetModules();
  });

  it.each(["tarn", "tedious"] as const)(
    "loads without %s, and only the SQL Server dialect fails",
    async (name) => {
      const { Kysely, KyselyDatasource, createKyselyMssqlDialect } =
        await importWithout(name);
      const db = new Kysely<{ user: { id: number } }>({
        dialect: createKyselyMssqlDialect({
          tediousConfig: { server: "localhost" },
        }),
      });

      const { error } = await new KyselyDatasource({ connection: db }).query(
        db.selectFrom("user").select("id")
      );

      expect(error?.message).toContain("pnpm add tarn tedious");
      await expect(db.destroy()).resolves.toBeUndefined();
    }
  );
});
