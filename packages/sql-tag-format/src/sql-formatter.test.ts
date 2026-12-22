import { sql } from "@flowblade/sql-tag";
import { describe, expect, it } from "vitest";

import {
  SqlFormatter,
  type SqlFormatterDialect,
  type SqlFormatterOptions,
} from "./sql-formatter";

describe("Sql tag formatter", () => {
  const dialects = [
    "bigquery",
    "db2",
    "db2i",
    "hive",
    "mariadb",
    "mysql",
    "n1ql",
    "plsql",
    "postgresql",
    "redshift",
    "singlestoredb",
    "snowflake",
    "spark",
    "sql",
    "sqlite",
    "tidb",
    "transactsql",
    "trino",
    "tsql",
  ] as const satisfies SqlFormatterDialect[];

  const formatterOptions = {
    keywordCase: "preserve",
    identifierCase: "preserve",
    dataTypeCase: "preserve",
    functionCase: "preserve",
    logicalOperatorNewline: "before",
    expressionWidth: 50,
    linesBetweenQueries: 1,
    denseOperators: false,
    newlineBeforeSemicolon: false,
    useTabs: false,
    tabWidth: 2,
  } as const satisfies SqlFormatterOptions;

  describe("formatOrNull", () => {
    it.each(dialects)("should format the query for %s", (dialect) => {
      const sqlFormatter = new SqlFormatter(dialect, formatterOptions);
      const formatted = sqlFormatter.formatOrThrow(
        sql`SELECT * FROM table WHERE id = 1`
      );

      expect(formatted).toMatchSnapshot("formatOrNull");
    });

    describe("formatOrThrow", () => {
      it.each(dialects)("should format the query for %s", (dialect) => {
        const sqlFormatter = new SqlFormatter(dialect, formatterOptions);
        const formatted = sqlFormatter.formatOrThrow(
          sql`SELECT * FROM table WHERE id = 1`
        );

        expect(formatted).toMatchSnapshot("formatOrThrow");
      });
    });
  });

  describe("Invalid query", () => {
    const invalidSql = sql`SELECT [A] FROM TABLE WHERE 1 = TABLE`;

    describe("formatOrNull", () => {
      it("should return null when the query is invalid", () => {
        const sqlFormatter = new SqlFormatter("sql", formatterOptions);
        const formatted = sqlFormatter.formatOrNull(invalidSql);

        expect(formatted).toBeNull();
      });
    });

    describe("formatOrThrow", () => {
      it("should return null when the query is invalid", () => {
        const sqlFormatter = new SqlFormatter("sql", formatterOptions);

        expect(() => {
          sqlFormatter.formatOrThrow(invalidSql);
        }).toThrow("Parse error: Unexpected");
      });
    });
  });

  describe("Complex transact sql query", () => {
    it("should format the query", () => {
      const sqlFormatter = new SqlFormatter("transactsql", formatterOptions);
      const sqlRaw = sql`
          -- TRANSACT-SQL
          DECLARE @InitialData NVARCHAR(MAX); 
          DECLARE @ProductToUpdate NVARCHAR(MAX);        
          SET @InitialData = ${JSON.stringify([])};
          SET @ProductToUpdate = ${JSON.stringify([])};
      
          -- DDL
          CREATE TABLE #correctedProducts (
            productId NVARCHAR(255),
            countryId NVARCHAR(10),
            productName NVARCHAR(255),
            createdAt DATETIME DEFAULT GETDATE(),
            updatedAt DATETIME DEFAULT GETDATE(),
          );
          
          -- INSERT
          INSERT INTO #correctedProducts (productId, countryId, productName)
             SELECT productId, countryId, productName
               FROM OPENJSON(@InitialData) WITH (
                   productId NVARCHAR(255), 
                   countryId NVARCHAR(255),
                   productName NVARCHAR(255)
               );
                
          -- FROM HERE I AM IN A SITUATION WHERE THE TABLE Is FILLED
          UPDATE T
          SET productName = tNewData.productName
          FROM (SELECT productId, countryId, productName 
                FROM OPENJSON(@ProductToUpdate) 
                WITH (
                    productId NVARCHAR(255), 
                    countryId NVARCHAR(255),
                    productName NVARCHAR(255))
                ) AS tNewData
          INNER JOIN #correctedProducts AS T
          ON tNewData.productId = T.productId and T.countryId = tNewData.countryId;    
          
          -- SELECT
          SELECT TOP ${sql.number(10)} productId, countryId, productName, createdAt, updatedAt 
          FROM #correctedProducts;
      `;

      const formatted = sqlFormatter.formatOrThrow(sqlRaw, {
        options: {
          /**
           * @see https://github.com/sql-formatter-org/sql-formatter/blob/master/docs/paramTypes.md#option-value
           */
          paramTypes: {
            positional: true,
          },
        },
      });

      expect(formatted).toMatchSnapshot();
    });
  });

  describe("queries with identifiers", () => {
    const query = sql`SELECT * FROM ${sql.identifier("main", "users")} WHERE id = ${1}`;

    it.each([
      ["duckdb", '"main"."users"', "$1"],
      ["postgresql", '"main"."users"', "$1"],
      ["spark", "`main`.`users`", "?"],
      ["mysql", "`main`.`users`", "?"],
      ["mariadb", "`main`.`users`", "?"],
      ["sqlite", '"main"."users"', "?"],
      ["snowflake", '"main"."users"', "?"],
      ["plsql", '"main"."users"', ":1"],
      ["transactsql", "[main].[users]", "@p1"],
      ["tsql", "[main].[users]", "@p1"],
    ] as const)("should quote them for %s", (dialect, table, placeholder) => {
      const formatted = new SqlFormatter(dialect).formatOrThrow(query, {
        // sql-formatter doesn't know the `?` placeholders of these two
        options:
          dialect === "spark" || dialect === "snowflake"
            ? { paramTypes: { positional: true } }
            : {},
      });

      expect(formatted.replaceAll(/\s+/g, " ")).toBe(
        `SELECT * FROM ${table} WHERE id = ${placeholder}`
      );
    });

    it("should fail for a language without matching dialect", () => {
      const formatter = new SqlFormatter("bigquery");

      expect(() => formatter.formatOrThrow(query)).toThrow(/compile/);
      expect(formatter.formatOrNull(query)).toBeNull();
    });
  });
});
