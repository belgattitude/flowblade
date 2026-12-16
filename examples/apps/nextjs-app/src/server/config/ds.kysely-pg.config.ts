import { KyselyDatasource } from "@flowblade/source-kysely";

import { dbKyselyPg } from "@/server/config/db.kysely-pg.config";

export const dsKyselyPg = new KyselyDatasource({
  connection: dbKyselyPg,
});
