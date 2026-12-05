import type { AnyExtension } from "@tiptap/core";
import { PlanRefExtension } from "./planRefExtension";
import { WorkRefExtension } from "./workRefExtension";
import { PrRefExtension } from "./prRefExtension";
import { FileRefExtension } from "./fileRefExtension";
import { SlashRefExtension } from "./slashRefExtension";
import { SessionRefExtension } from "./sessionRefExtension";


export const referenceExtensions: AnyExtension[] = [
  PlanRefExtension,
  WorkRefExtension,
  PrRefExtension,
  FileRefExtension,
  SlashRefExtension,
  SessionRefExtension,
];
