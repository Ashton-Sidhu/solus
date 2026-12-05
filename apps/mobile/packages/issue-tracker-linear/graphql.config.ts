import { defineConfig } from "@effect/graphql-generator/Config";


export default defineConfig({
  schema: "./schema/linear.graphql",
  documents: ["src/**/*.graphql"],
  scalars: {
    DateTime: "effect/Schema#String",
    JSONObject: "effect/Schema#Json",
    JSON: "effect/Schema#Json",
    DateTimeOrDuration: "effect/Schema#String",
    Duration: "effect/Schema#String",
    TimelessDate: "effect/Schema#String",
    TimelessDateOrDuration: "effect/Schema#String",
  },
});
