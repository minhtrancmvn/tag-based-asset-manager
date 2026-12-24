/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Full source commit ID; set only by the release workflows. */
  readonly VITE_SOURCE_COMMIT?: string;
}
