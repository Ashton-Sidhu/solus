import * as HostProcess from "../HostProcess.ts";
import { unsetInheritedGitRepositoryEnv } from "./gitRepositoryEnv.ts";


for (const name of Object.keys(
  unsetInheritedGitRepositoryEnv(process.env, HostProcess.Platform.defaultValue()),
)) {
  delete process.env[name];
}
