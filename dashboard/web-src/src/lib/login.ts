// Sign in to an agent CLI (server login.ts). Every call is a POST, so the
// sign-in link and one-time code need the page's token.
import { post } from "./store"

export interface LoginView {
  agent: string
  state: "none" | "running" | "done" | "failed"
  url: string | null
  /** The one-time code to enter on the sign-in page. */
  code: string | null
  /** The CLI takes a code from the sign-in page. */
  takes_code: boolean
  error: string | null
  ended_at: string | null
  /** The environment variable that supplies the credential: a sign-in does not replace it. */
  credential_var: string | null
}
export interface LoginStatus { agent: string; installed: boolean; signed_in: boolean; credential_var: string | null }

export const readLogin = (agent: string) => post<LoginView>("/api/login/read", { agent })
export const startLogin = (agent: string) => post<LoginView>("/api/login/start", { agent })
export const cancelLogin = (agent: string) => post<LoginView>("/api/login/cancel", { agent })
export const sendLoginCode = (agent: string, code: string) => post<LoginView>("/api/login/code", { agent, code })
export const loginStatuses = async () => (await post<{ agents: LoginStatus[] }>("/api/login/status")).agents
