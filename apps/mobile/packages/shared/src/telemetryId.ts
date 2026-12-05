import { sha256 } from "@noble/hashes/sha2";
import * as Hex from "effect/encoding/Hex";

export const hashTelemetryId = (value: string): string =>
  Hex.encode(sha256(new TextEncoder().encode(value)));

export const isTelemetryIdHash = (value: string): boolean => /^[0-9a-f]{64}$/u.test(value);
