type NativeViewResolutionError = Error & {
  readonly _tag: "NativeViewResolutionError";
  readonly nativeModuleName: string;
};

export function nativeViewResolutionError(input: {
  readonly nativeModuleName: string;
  readonly cause: unknown;
}): NativeViewResolutionError {
  return Object.assign(
    new Error(`Failed to resolve native view ${input.nativeModuleName}.`, { cause: input.cause }),
    {
      name: "NativeViewResolutionError",
      _tag: "NativeViewResolutionError" as const,
      nativeModuleName: input.nativeModuleName,
    },
  );
}
