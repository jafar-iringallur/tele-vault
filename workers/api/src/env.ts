export interface Env {
  DB: D1Database;
  /** Static assets (the web app). Present when deployed as one Worker; absent in unit tests. */
  ASSETS?: Fetcher;
  /**
   * Optional. Only needed when the web app is hosted on a different origin than this Worker
   * (for example `vite dev` on another port). Same-origin deployments leave it unset and no
   * cross-origin access is allowed at all.
   */
  ALLOWED_ORIGIN?: string;
  /** Secret, 16+ characters. Required once, to create the vault and to run the setup check. */
  SETUP_SECRET: string;
  /** Secret: the BotFather token. Never sent to the browser. */
  TG_BOT_TOKEN: string;
  /** Optional. A self-hosted Bot API server (or a test double) instead of api.telegram.org. */
  TG_API_BASE?: string;
  /** Id of the private storage channel, e.g. -1001234567890 (the bot must be its admin). */
  TG_CHAT_ID: string;
  /** Optional. Where the face models are hosted (a folder URL ending in /). */
  FACE_MODEL_BASE?: string;
}

export type AppEnv = { Bindings: Env };
