// Ambient FIN environment for the pod mixin (Graphic Builder runtime).

// finstack is provided by the FIN shell; absent in bare test pages.
declare var finstack:
  | { eval(axon: string): Promise<unknown> }
  | undefined;

// UMD envelope feature-detection targets (absent in the browser).
declare var define:
  | { (deps: unknown[], factory: () => unknown): void; amd?: unknown }
  | undefined;
declare var module: { exports: unknown } | undefined;
