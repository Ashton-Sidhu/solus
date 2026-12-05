import { Database } from 'bun:sqlite'

type Prepared = ReturnType<Database['prepare']>

export class DatabaseSync extends Database {
  readonly #statements = new Set<Prepared>()

  constructor(path: string, options?: { readOnly?: boolean }) {
    super(path, options?.readOnly ? { readonly: true } : undefined)
  }

  prepare(...args: Parameters<Database['prepare']>): Prepared {
    const statement = super.prepare(...args)
    this.#statements.add(statement)
    return statement
  }

  close(): void {
    for (const statement of this.#statements) statement.finalize()
    this.#statements.clear()
    super.close(true)
  }
}
