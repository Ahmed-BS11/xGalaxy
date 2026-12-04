/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DATA_URL?: string;
  readonly VITE_SEARCH_MODEL_DTYPE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
