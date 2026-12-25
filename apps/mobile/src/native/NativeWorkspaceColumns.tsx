export const NATIVE_WORKSPACE_COLUMNS_SUPPORTED: boolean = false;
export const NATIVE_METRICS_TIMEOUT_MS = 0;

export function nativeWorkspaceColumnsSupportedFor(_metrics: unknown) {
  return NATIVE_WORKSPACE_COLUMNS_SUPPORTED;
}

export function useNativeWorkspaceColumnsReady() {
  return true;
}

export function useNativeWorkspaceColumnsSupported() {
  return NATIVE_WORKSPACE_COLUMNS_SUPPORTED;
}
