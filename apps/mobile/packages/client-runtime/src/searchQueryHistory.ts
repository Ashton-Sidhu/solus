import * as Schema from "effect/Schema";

const isString = Schema.is(Schema.String);

export function rememberSearchQuery(history: ReadonlyArray<string>, value: string) {
  const query = value.trim();
  return query.length === 0
    ? history
    : [query, ...history.filter((previous) => previous !== query)].slice(0, 10);
}

export function readSearchQueryHistory(value: ReadonlyArray<unknown>): ReadonlyArray<string> {
  return [
    ...new Set(
      value
        .filter(isString)
        .map((query) => query.trim())
        .filter(Boolean),
    ),
  ].slice(0, 10);
}
