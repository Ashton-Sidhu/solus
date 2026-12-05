import * as Effect from "effect/Effect";

import * as LinearApi from "./LinearApi.ts";
import * as LinearIssueTracker from "./LinearIssueTracker.ts";

export const make = LinearIssueTracker.make.pipe(
  Effect.provideServiceEffect(LinearApi.LinearApi, LinearApi.make),
);
