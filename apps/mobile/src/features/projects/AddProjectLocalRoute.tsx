import type { StaticScreenProps } from "@react-navigation/native";
import { AddProjectLocalFolderScreen } from "./AddProjectScreen";

export type FolderMove = { sessionId: string; from: string; onlyIfMissing?: boolean; initialPath?: string };

type AddProjectLocalRouteParams = {
  readonly moveSession?: FolderMove;
  readonly environmentId?: string | string[];
  readonly solusProjectId?: string | string[];
  readonly projectWith?: string | string[];
};

export function AddProjectLocalRoute({
  route,
}: StaticScreenProps<AddProjectLocalRouteParams | undefined>) {
  return <AddProjectLocalFolderScreen {...(route.params ?? {})} />;
}
