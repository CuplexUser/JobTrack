/**
 * Bringing an existing database up to the current schema.
 *
 * repolayer's `ensureTable` creates a table that is missing but never alters one that is
 * there, so without this a field added to `schema.ts` would exist only in databases created
 * afterwards. This closes that gap for the one change that is always safe to make
 * unattended: adding a nullable column. Nothing is dropped, renamed or retyped, existing rows
 * read back null, and an older build keeps working against the altered table because it names
 * the columns it reads.
 *
 * There is no version table. What is missing is read from the live table each time
 * (`verifyTable`), so running this twice, or from the API and the MCP server at once, ends in
 * the same place. A change that is not a new nullable column needs a real migration.
 *
 * The `ALTER TABLE` runs on the engine's own connection because repolayer deliberately has
 * no raw SQL on `Repo`. This file is the one place JobTrack uses that.
 */

import type { FieldMap, FieldType, Repo, Schema } from 'repolayer';
import type { Config, DriverName } from '../config.js';

/** How each engine stores a field: the same types `ensureTable` creates columns with. */
const COLUMN_TYPES: Record<DriverName, Record<FieldType, string>> = {
  sqlite: {
    string: 'TEXT',
    number: 'REAL',
    integer: 'INTEGER',
    boolean: 'INTEGER',
    date: 'TEXT',
    json: 'TEXT',
    binary: 'BLOB',
  },
  postgres: {
    string: 'TEXT',
    number: 'DOUBLE PRECISION',
    integer: 'BIGINT',
    boolean: 'BOOLEAN',
    date: 'TIMESTAMPTZ',
    json: 'JSONB',
    binary: 'BYTEA',
  },
  mysql: {
    string: 'TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin',
    number: 'DOUBLE',
    integer: 'BIGINT',
    boolean: 'TINYINT(1)',
    date: 'DATETIME(6)',
    json: 'LONGTEXT',
    binary: 'LONGBLOB',
  },
};

type Verifiable = Pick<Repo<unknown>, 'verifyTable'>;

/** Run one statement on a connection of the configured engine. */
async function runStatement(config: Config, sql: string): Promise<void> {
  switch (config.driver) {
    case 'sqlite': {
      const { openSqlite } = await import('repolayer/sqlite');
      // The connection every repo on this file already shares, so it is not closed here.
      await openSqlite({ file: config.databaseFile }).executor.query(sql, []);
      return;
    }
    case 'postgres': {
      const { PostgresConnection } = await import('repolayer/postgres');
      const connection = await PostgresConnection.create({ connectionString: config.databaseUrl!, max: 1 });
      try {
        await connection.executor.query(sql, []);
      } finally {
        await connection.end();
      }
      return;
    }
    case 'mysql': {
      const { MysqlConnection } = await import('repolayer/mysql');
      const connection = await MysqlConnection.create({ connectionString: config.databaseUrl!, max: 1 });
      try {
        await connection.executor.query(sql, []);
      } finally {
        await connection.end();
      }
      return;
    }
  }
}

async function missingColumns(repo: Verifiable) {
  const { findings } = await repo.verifyTable();
  return findings.filter((finding) => finding.kind === 'missingColumn');
}

/** Add every column the schema declares and the live table lacks. Returns the ones added. */
export async function addMissingColumns(
  config: Config,
  table: string,
  schema: Schema,
  repo: Verifiable,
): Promise<string[]> {
  const added: string[] = [];

  for (const { field, column } of await missingColumns(repo)) {
    const def = field === undefined ? undefined : (schema.fields as FieldMap)[field];
    if (!def?.nullable || def.unique) {
      throw new Error(
        `The database has no column ${table}.${column}, and it cannot be added automatically: only nullable, non-unique columns can.`,
      );
    }

    try {
      const type = COLUMN_TYPES[config.driver][def.type];
      await runStatement(config, `ALTER TABLE ${table} ADD COLUMN ${column} ${type} NULL`);
      added.push(column);
    } catch (error) {
      // The API and the MCP server may start together, and only one of them gets to add it.
      if ((await missingColumns(repo)).some((finding) => finding.column === column)) throw error;
    }
  }

  return added;
}
