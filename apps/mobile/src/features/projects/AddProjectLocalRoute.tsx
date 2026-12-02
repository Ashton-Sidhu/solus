import type { StaticScreenProps } from "@react-navigation/native";
import { AddProjectLocalFolderScreen } from "./AddProjectScreen";

export type FolderMove = { sessionId: string; from: string; onlyIfMissing?: boolean; initialPath?: string };

type AddProjectLocalRouteParams = {
  readonly moveSession?: FolderMove;
  readonly environmentId?: string | string[];
  /** Solus: the codebase that gets the folder as a root. Without it, the folder becomes a project. */
  readonly codebaseId?: string | string[];
  /** Solus: the first folder of a new codebase. The chosen folder becomes its second folder. */
  readonly codebaseWith?: string | string[];
};

export function AddProjectLocalRoute({
  route,
}: StaticScreenProps<AddProjectLocalRouteParams | undefined>) {
  return <AddProjectLocalFolderScreen {...(route.params ?? {})} />;
}
